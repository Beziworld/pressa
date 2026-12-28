import { contrast } from '@/core/colors';
import { at } from '../base';
import { t } from '../t';
import { createDocument, Editor, Extension, getHTMLFromFragment, getSchema, type AnyExtension } from '@tiptap/core';
import { Collaboration } from '@tiptap/extension-collaboration';
import { CollaborationCaret } from '@tiptap/extension-collaboration-caret';
import { TableKit } from '@tiptap/extension-table';
import { CharacterCount, Placeholder } from '@tiptap/extensions';
import { DOMParser, Fragment, Slice, type Node as Block } from '@tiptap/pm/model';
import { NodeSelection, Plugin, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import StarterKit from '@tiptap/starter-kit';
import type { Field } from '@/core/fields';
import { icon } from '@/icons';
import { CATALOG, CATEGORIES, PARTS, type BlockInfo } from './catalog';
import { startBin } from './bin';
import type { Pasted } from './paste';
import { sourceOf as sourceOfPaste } from './paste-source';
import { escapeHtml } from '@/core/links';
import { startFinding } from './find-panel';
import { startKeys, type Action } from './keys';
import { startStyle } from './style-panel';
import { startVoice } from './voice';
import { startSuggesting } from './suggest-panel';
import { startWriting } from './writing';
import { DIRECT, suggestions } from './suggest';
import { carry } from './carry';
import { startGaps } from './gaps';
import { Blocks, manyBlocks, repeat, shift, stretch } from './many';
import { Flow } from './flow';
import { announce, startMentions } from './mention';
import { signs } from './signs';
import { startRemarks } from './remarks';
import { startPeople } from './people';
import { headingsOf, startSheet } from './sheet';
import { shareForm, type FormParts } from '../form-share';
import type { Notes } from '../notes';
import { BlockStyles, blockNodes, Named, Remark, TextColor, BLOCKS, type Tools as NodeTools } from './nodes';
import { caret, FIELD, joinHtml, marked, openLive, ownText, sendMoment, shareText, tellJoined } from './live';
import { lookAfter } from './words';
import { embedSource } from '@/core/embed';

interface DynamicBlock {
  name: string;
  label: string;
  icon: string;
  category: string;
  description?: string;
  keywords?: string;
  fields: Field[];
}
interface Tools extends Omit<NodeTools, 'preview' | 'describe'> {
  notes?: Notes;
  touch: (live?: boolean) => void;
  live?: {
    post: string;
    build: string;
    user: { id: number; name: string; photo?: string };
    level: 'read' | 'comment' | 'suggest' | 'edit';
  };
  form: FormParts;
  toast: (text: string, ok?: boolean) => void;
}
interface Unit {
  node: Block;
  pos: number;
}

const h = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<Record<string, any>> = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (name === 'icon') node.innerHTML = icon(value) + node.innerHTML;
    else if (name.startsWith('on')) node.addEventListener(name.slice(2), value);
    else if (name in node && !name.startsWith('aria-')) (node as any)[name] = value;
    else node.setAttribute(name, String(value));
  }
  node.append(...children);
  return node;
};
const tool = (name: string, label: string, run: () => void, pressed?: boolean): HTMLButtonElement =>
  h('button', {
    type: 'button',
    className: 'tool',
    icon: name,
    'aria-label': label,
    'data-tip': label,
    'aria-pressed': pressed === undefined ? undefined : String(pressed),
    onclick: run,
  });

/** Nodes whose inner paragraphs belong to the block itself. */
/** Languages whose code gets colours on the site. */
const CODES = [
  'bash',
  'c',
  'cpp',
  'csharp',
  'css',
  'diff',
  'go',
  'graphql',
  'html',
  'ini',
  'java',
  'javascript',
  'json',
  'kotlin',
  'less',
  'lua',
  'makefile',
  'markdown',
  'objectivec',
  'perl',
  'php',
  'python',
  'r',
  'ruby',
  'rust',
  'scss',
  'shell',
  'sql',
  'swift',
  'typescript',
  'vbnet',
  'wasm',
  'xml',
  'yaml',
];
const CLOSED = new Set(['bulletList', 'orderedList', 'blockquote', 'table', 'codeBlock']);
const units = (state: EditorState): Unit[] => {
  const { selection } = state;
  const { $from } = selection;
  const path: Unit[] = [];
  for (let depth = 1; depth <= $from.depth; depth++) {
    const node = $from.node(depth);
    if (!BLOCKS.includes(node.type.name)) continue;
    path.push({ node, pos: $from.before(depth) });
    if (CLOSED.has(node.type.name)) return path;
  }
  if (selection instanceof NodeSelection && BLOCKS.includes(selection.node.type.name))
    path.push({ node: selection.node, pos: selection.from });
  return path;
};
const current = (state: EditorState): Unit | undefined => units(state).at(-1);

export interface Writing {
  /** Finishes what is on its way and tells where the text of the form comes from; null when others cannot be reached. */
  settle(): Promise<string | null>;
}
export async function start(area: HTMLTextAreaElement, tools: Tools): Promise<Writing> {
  const $ = <T extends HTMLElement = HTMLElement>(selector: string): T => document.querySelector<T>(selector)!;
  const dynamic: DynamicBlock[] = JSON.parse($('#block-types').textContent!);
  const infos: BlockInfo[] = [
    ...CATALOG,
    ...dynamic.map((block) => ({
      ...block,
      category: block.category || 'dynamic',
      html: `<div class="block-dynamic" data-block="${block.name}" data-attrs="{}"></div>`,
    })),
  ];
  const describe = (name: string): { label: string; icon: string } =>
    infos.find((info) => info.name === name) ?? PARTS[name] ?? { label: t('Blok niedostępny'), icon: 'plug' };
  const about = (node: Block): { label: string; icon: string } =>
    describe(node.type.name === 'dynamic' ? node.attrs.block : node.type.name);
  const scroller = $('.ed-canvas');
  const mount = $('#blocks');
  const left = $('.ed-left');
  const side = $('#tab-block');

  const previews = new Map<string, Promise<string>>();
  const preview = (block: string, data: Record<string, any>): Promise<string> => {
    const key = JSON.stringify([block, data]);
    if (!previews.has(key)) {
      const body = new FormData();
      body.set('name', block);
      body.set('data', JSON.stringify(data));
      previews.set(
        key,
        fetch(at('/admin/api/block'), { method: 'POST', body })
          .then((response) => (response.ok ? response.text() : ''))
          .catch(() => ''),
      );
    }
    return previews.get(key)!;
  };

  type Mode = 'visual' | 'html' | 'markdown';
  let writing: Mode = 'visual';
  const highlight = Extension.create({
    name: 'currentBlock',
    addProseMirrorPlugins: () => [
      manyBlocks(),
      new Plugin({
        props: {
          decorations: (state) => {
            const unit = state.selection instanceof Blocks ? undefined : current(state);
            return unit
              ? DecorationSet.create(state.doc, [Decoration.node(unit.pos, unit.pos + unit.node.nodeSize, { class: 'is-current' })])
              : null;
          },
        },
      }),
    ],
  });
  /** Text as it was last handed over, to tell real changes from the housekeeping of the editor. */
  let written = '';
  let ready = false;
  /** Loaded beside the editor, because it is large and most visits paste nothing. */
  let cleaner: typeof import('./paste') | null = null;
  void import('./paste').then(
    (module) => {
      cleaner = module;
    },
    () => undefined,
  );
  /** Whether others changed the text while it was written here as plain HTML or Markdown, and what it looked like before. */
  let passed = false;
  let base = '';
  /** The build of a text, without its words, pictures and addresses. Paragraphs, points, rows and questions in a row count as one. */
  const shapeOf = (node: Block): string => {
    const inside: string[] = [];
    if (!node.isTextblock)
      node.forEach((child) => {
        const shape = shapeOf(child);
        if (!(['paragraph', 'listItem', 'tableRow', 'details'].includes(child.type.name) && inside.at(-1) === shape)) inside.push(shape);
      });
    const { src: _, alt: __, href: ___, images: ____, caption: _____, blank: ______, ...looks } = node.attrs;
    return `${node.type.name}${JSON.stringify(looks)}[${inside.join('')}]`;
  };
  /** Keeps the build of a locked page. What others change in the same text passes, because the server has already judged it. */
  const Locked = Extension.create({
    name: 'lockedLayout',
    addProseMirrorPlugins: () => [
      new Plugin({
        filterTransaction: (transaction, state) => {
          if (!transaction.docChanged || transaction.getMeta('y-sync$') || !ready || shapeOf(state.doc) === shapeOf(transaction.doc))
            return true;
          tools.toast(t('Układ tej strony jest zablokowany. Możesz zmieniać teksty i zdjęcia.'));
          return false;
        },
      }),
    ],
  });
  const extensions = (together: boolean): AnyExtension[] => [
    ...($('.ed').classList.contains('is-locked') ? [Locked] : []),
    Flow,
    StarterKit.configure({
      ...(together ? { undoRedo: false as const } : {}),
      link: { openOnClick: false, autolink: true, HTMLAttributes: { target: null, rel: null } },
      dropcursor: { width: 3, color: 'var(--accent)' },
    }),
    TableKit.configure({ table: { resizable: false } }),
    CharacterCount,
    BlockStyles,
    TextColor,
    Named,
    Remark,
    ...suggestions(BLOCKS),
    highlight,
    ...blockNodes({ ...tools, preview, describe }),
    Placeholder.configure({
      includeChildren: true,
      showOnlyCurrent: false,
      placeholder: ({ node, hasAnchor }) =>
        (
          ({ heading: t('Nagłówek'), detailsSummary: t('Pytanie'), button: t('Tekst przycisku'), codeBlock: t('Wklej kod') }) as Record<
            string,
            string
          >
        )[node.type.name] ?? (node.type.name === 'paragraph' && hasAnchor ? t('Pisz albo wpisz /, aby wybrać blok') : ''),
    }),
  ];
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
          insert(`<figure class="embed"><iframe src="${embed}"></iframe></figure>`);
          return true;
        }
        const html = event.clipboardData?.getData('text/html') ?? '';
        const files = [...(event.clipboardData?.files ?? [])];
        // With Shift the person asks for the bare text, and the editor has it ready.
        const bare = (view as unknown as { input?: { shiftKey?: boolean } }).input?.shiftKey;
        const source = bare || view.state.selection.$from.parent.type.spec.code ? null : sourceOfPaste(html, text);
        if (source && text)
          return pasteFrom(
            source,
            html,
            text,
            files.filter((file) => file.type.startsWith('image/')),
          );
        // Programs that copy a picture add its file next to the text; the text matters more.
        return (!html.trim() || !text) && !bare && upload(files);
      },
      handleDrop: (view, event, _slice, moved) => {
        if (moved || !event.dataTransfer?.files.length) return false;
        const at = view.posAtCoords({ left: event.clientX, top: event.clientY });
        if (at) view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(at.pos))));
        return upload([...event.dataTransfer.files]);
      },
    },
    onUpdate: () => {
      if (!ready || writing !== 'visual') return;
      // The editor keeps an empty paragraph at the end for the cursor, which is not a change of the text.
      const next = output();
      if (next === written) return;
      written = next;
      area.value = next;
      tools.touch(!!live);
    },
  });

  /** HTML to store: empty media and the trailing blank paragraph are left out. */
  function output(): string {
    return tidy(editor.getHTML());
  }
  function tidy(html: string): string {
    const holder = document.createElement('template');
    holder.innerHTML = html;
    holder.content
      .querySelectorAll('.block-image:not(:has(img)), .block-gallery:empty, .block-video:empty, .block-file:empty, .embed:empty')
      .forEach((node) => node.remove());
    holder.content.querySelectorAll('figcaption:empty').forEach((node) => node.remove());
    while (holder.content.lastElementChild?.matches('p:empty')) holder.content.lastElementChild.remove();
    return holder.innerHTML;
  }
  written = output();
  ready = true;
  if (level === 'read' || level === 'comment' || (level === 'suggest' && !live)) editor.setEditable(false);
  if (level !== 'edit' && !live) tools.toast(t('Nie udało się połączyć ze wspólnym dokumentem. Widzisz ostatnio zapisaną wersję.'));
  if (live) {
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
    if (level === 'edit' && (written !== stored || title.value !== shown)) {
      area.value = written;
      tools.touch(true);
      offerStored(live.unsaved);
    }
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
              h('button', { type: 'button', className: 'plain danger', onclick: () => void live!.drop() }, t('Odrzuć')),
              h('button', { type: 'button', className: 'plain', onclick: () => box.remove() }, t('Anuluj')),
            );
          },
        },
        t('Wróć do zapisanej wersji'),
      ),
    );
    document.body.append(box);
  }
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
    const images = files.filter((file) => file.type.startsWith('image/'));
    if (!images.length) return false;
    void (async () => {
      for (const file of images) {
        const body = new FormData();
        body.append('file', file);
        const response = await fetch(at('/admin/api/media'), { method: 'POST', body });
        const data = await response.json();
        if (response.ok) insert(`<figure class="block-image"><img src="${encodeURI(data.url)}"><figcaption></figcaption></figure>`);
        else tools.toast(data.error);
      }
    })();
    return true;
  }

  const select = (pos: number): void => {
    const node = editor.state.doc.nodeAt(pos);
    if (!node) return;
    const selection =
      node.isAtom || !node.isTextblock
        ? NodeSelection.create(editor.state.doc, pos)
        : TextSelection.near(editor.state.doc.resolve(pos + 1));
    editor.view.dispatch(editor.state.tr.setSelection(selection).scrollIntoView());
    editor.view.focus();
  };
  /** Places HTML at the given spot, or after the current block, or instead of it when it is an empty paragraph. */
  function insert(html: string, spot?: number): void {
    const unit = current(editor.state);
    const { doc } = editor.state;
    let from = doc.content.size;
    let to = from;
    if (spot !== undefined) from = to = spot;
    else if (editor.state.selection instanceof Blocks) from = to = editor.state.selection.to;
    else if (unit) {
      const path = units(editor.state).filter(({ node }) => !(node.type.name in PARTS));
      const host = unit.node.type.name === 'column' ? { pos: unit.pos + 1, node: null } : (path.at(-1) ?? unit);
      if (!host.node) from = to = unit.pos + unit.node.nodeSize - 1;
      else if (host.node.type.name === 'paragraph' && !host.node.content.size) {
        from = host.pos;
        to = host.pos + host.node.nodeSize;
      } else from = to = host.pos + host.node.nodeSize;
    }
    const holder = document.createElement('div');
    holder.innerHTML = html;
    const tr = editor.state.tr.replaceWith(from, to, DOMParser.fromSchema(editor.schema).parse(holder).content);
    const node = tr.doc.nodeAt(from);
    if (node)
      tr.setSelection(
        node.isAtom || node.type.name === 'image' ? NodeSelection.create(tr.doc, from) : TextSelection.near(tr.doc.resolve(from + 1)),
      );
    editor.view.dispatch(tr.scrollIntoView());
    editor.view.focus();
  }
  /** Carries out what concerns several chosen blocks; tells whether there were any. */
  const together = (change: Transaction | null): boolean => {
    if (change) {
      editor.view.dispatch(change);
      editor.view.focus();
    }
    return !!change;
  };
  function move(step: -1 | 1): void {
    if (editor.state.selection instanceof Blocks) return void together(shift(editor.state, step));
    const unit = current(editor.state);
    if (!unit) return;
    const { state } = editor;
    const $pos = state.doc.resolve(unit.pos);
    const target = $pos.index() + step;
    if (target < 0 || target >= $pos.parent.childCount) return;
    const sibling = $pos.parent.child(target);
    const at = step < 0 ? unit.pos - sibling.nodeSize : unit.pos + sibling.nodeSize;
    const tr = state.tr.delete(unit.pos, unit.pos + unit.node.nodeSize).insert(at, unit.node);
    const offset = state.selection.from - unit.pos;
    tr.setSelection(
      state.selection instanceof NodeSelection
        ? NodeSelection.create(tr.doc, at + offset)
        : TextSelection.near(tr.doc.resolve(at + offset)),
    );
    editor.view.dispatch(tr.scrollIntoView());
    editor.view.focus();
  }
  const remove = (): void => {
    if (editor.state.selection instanceof Blocks) return void together(editor.state.tr.deleteSelection());
    const unit = current(editor.state);
    if (!unit) return;
    let { pos, node } = unit;
    for (
      let $pos = editor.state.doc.resolve(pos);
      $pos.parent.childCount === 1 && $pos.depth && ['columns', 'column', 'buttons'].includes($pos.parent.type.name);
      $pos = editor.state.doc.resolve(pos)
    ) {
      node = $pos.parent;
      pos = $pos.before();
    }
    editor
      .chain()
      .deleteRange({ from: pos, to: pos + node.nodeSize })
      .focus()
      .run();
  };
  const duplicate = (): void => {
    if (together(repeat(editor.state))) return;
    const unit = current(editor.state);
    if (unit) {
      const at = unit.pos + unit.node.nodeSize;
      editor.view.dispatch(editor.state.tr.insert(at, unit.node));
      select(at);
    }
  };
  const addNear = (before: boolean): void => {
    const unit = current(editor.state);
    if (!unit) return;
    const { paragraph, column, button } = editor.schema.nodes;
    const fresh =
      unit.node.type.name === 'column' ? column.createAndFill()! : unit.node.type.name === 'button' ? button.create() : paragraph.create();
    const at = before ? unit.pos : unit.pos + unit.node.nodeSize;
    const tr = editor.state.tr.insert(at, fresh);
    editor.view.dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(at + 1))));
    editor.view.focus();
  };
  /** Chooses the current block as a whole, and with another turn the one it stands in. */
  const whole = (): void => {
    const { selection, doc } = editor.state;
    const unit = units(editor.state).at(selection instanceof NodeSelection && !selection.node.isInline ? -2 : -1);
    if (unit) together(editor.state.tr.setSelection(NodeSelection.create(doc, unit.pos)));
  };
  const more_ = (): void => {
    const { selection } = editor.state;
    if (!(selection instanceof Blocks || (selection instanceof NodeSelection && !selection.node.isInline))) whole();
    together(stretch(editor.state, 1));
  };
  const group = (): void => {
    const { selection } = editor.state;
    if (selection instanceof Blocks) {
      const { from, to } = selection;
      editor.view.dispatch(
        editor.state.tr.replaceWith(from, to, editor.schema.nodes.group.create({ bg: 'band', pad: 'm' }, selection.content().content)),
      );
      return select(from);
    }
    const unit = current(editor.state);
    if (unit) {
      const { group: type } = editor.schema.nodes;
      editor.view.dispatch(
        editor.state.tr.replaceWith(unit.pos, unit.pos + unit.node.nodeSize, type.create({ bg: 'band', pad: 'm' }, unit.node)),
      );
      select(unit.pos);
    }
  };
  const ungroup = (): void => {
    const unit = current(editor.state);
    if (unit) editor.view.dispatch(editor.state.tr.replaceWith(unit.pos, unit.pos + unit.node.nodeSize, unit.node.content));
    editor.view.focus();
  };
  const set = (attributes: Record<string, any>): void => {
    const unit = current(editor.state);
    if (!unit) return;
    const tr = editor.state.tr;
    for (const [name, value] of Object.entries(attributes)) tr.setNodeAttribute(unit.pos, name, value);
    if (editor.state.selection instanceof NodeSelection) tr.setSelection(NodeSelection.create(tr.doc, unit.pos));
    editor.view.dispatch(tr);
  };
  const turnInto: { label: string; icon: string; run: () => void }[] = [
    { label: t('Akapit'), icon: 'paragraph', run: () => editor.chain().focus().clearNodes().setParagraph().run() },
    ...([2, 3, 4] as const).map((level) => ({
      label: t('Nagłówek {level}', { level }),
      icon: `h${level}`,
      run: () => void editor.chain().focus().clearNodes().setHeading({ level }).run(),
    })),
    { label: t('Lista'), icon: 'list', run: () => editor.chain().focus().clearNodes().toggleBulletList().run() },
    { label: t('Lista numerowana'), icon: 'ordered', run: () => editor.chain().focus().clearNodes().toggleOrderedList().run() },
    { label: t('Cytat'), icon: 'quote', run: () => editor.chain().focus().clearNodes().toggleBlockquote().run() },
    { label: t('Kod'), icon: 'code', run: () => editor.chain().focus().clearNodes().toggleCodeBlock().run() },
  ];

  /* Menus */
  const popup = h('div', { className: 'ed-menu', hidden: true });
  document.body.append(popup);
  let anchor: Element | null = null;
  const closeMenu = (): void => {
    popup.hidden = true;
    anchor?.setAttribute('aria-expanded', 'false');
    anchor = null;
  };
  function openMenu(button: Element, content: Node[]): void {
    if (anchor === button) return closeMenu();
    closeMenu();
    anchor = button;
    button.setAttribute('aria-expanded', 'true');
    popup.replaceChildren(...content);
    popup.hidden = false;
    // A shortcut may open the menu of a tool that is not on the screen; it then comes up at the caret.
    const box = button.getClientRects().length ? button.getBoundingClientRect() : editor.view.coordsAtPos(editor.state.selection.from);
    popup.style.left = `${Math.max(8, Math.min(box.left, innerWidth - popup.offsetWidth - 8))}px`;
    popup.style.top = `${box.bottom + popup.offsetHeight + 6 > innerHeight ? Math.max(8, box.top - popup.offsetHeight - 6) : box.bottom + 6}px`;
    popup.querySelector<HTMLElement>('input, button')?.focus();
  }
  const entry = (name: string, label: string, run: () => void, danger = false): HTMLButtonElement =>
    h(
      'button',
      {
        type: 'button',
        className: danger ? 'danger' : '',
        icon: name,
        onclick: () => {
          closeMenu();
          run();
        },
      },
      label,
    );
  document.addEventListener('pointerdown', (event) => {
    const target = event.target as Element;
    if (!popup.hidden && !popup.contains(target) && !anchor?.contains(target)) closeMenu();
  });
  popup.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeMenu();
      editor.commands.focus();
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const list = [...popup.querySelectorAll('button')];
      list.at((list.indexOf(document.activeElement as HTMLButtonElement) + (event.key === 'ArrowDown' ? 1 : -1)) % list.length)?.focus();
    }
  });

  function linkMenu(button: Element, address: string, save: (url: string) => void): void {
    const input = h('input', {
      type: 'text',
      value: address,
      placeholder: t('Adres albo tytuł treści'),
      'aria-label': t('Adres odnośnika'),
    });
    const list = h('div', { className: 'ed-found' });
    let timer = 0;
    const done = (url: string): void => {
      closeMenu();
      save(url.trim());
    };
    input.oninput = () => {
      clearTimeout(timer);
      if (/^(https?:|mailto:|tel:|\/|#)/.test(input.value) || input.value.length < 2) return list.replaceChildren();
      timer = window.setTimeout(async () => {
        const response = await fetch(at(`/admin/api/posts?${new URLSearchParams({ q: input.value })}`));
        if (response.ok)
          list.replaceChildren(
            ...((await response.json()).items as { label: string; detail: string; link: string }[])
              .slice(0, 6)
              .map((item) => h('button', { type: 'button', onclick: () => done(item.link) }, item.label, h('small', {}, item.detail))),
          );
      }, 220);
    };
    input.onkeydown = (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        done(input.value);
      }
    };
    openMenu(button, [
      h(
        'div',
        { className: 'ed-link' },
        input,
        h('button', { type: 'button', className: 'primary', onclick: () => done(input.value) }, t('Zapisz')),
        ...(address ? [h('button', { type: 'button', className: 'plain', onclick: () => done('') }, t('Usuń'))] : []),
      ),
      list,
    ]);
  }

  /* Floating toolbar */
  const bar = h('div', { className: 'ed-bar', role: 'toolbar', 'aria-label': t('Narzędzia bloku'), hidden: true });
  /** The place between blocks a list was opened for. Others may write above it in the meantime. */
  let spot = 0;
  editor.on('transaction', ({ transaction }) => {
    spot = transaction.mapping.map(spot);
  });
  function chooseBlock(button: Element, at: number): void {
    spot = at;
    const search = h('input', { type: 'search', placeholder: t('Szukaj bloku'), 'aria-label': t('Szukaj bloku') });
    const list = h('div', { className: 'ed-found' });
    const put = (info: BlockInfo): void => {
      closeMenu();
      insert(info.html, spot);
    };
    const found = (): BlockInfo[] => infos.filter((info) => matches(info, search.value));
    const draw = (): void => {
      const items = found();
      list.replaceChildren(
        ...(items.length
          ? items.map((info) => h('button', { type: 'button', icon: info.icon, onclick: () => put(info) }, info.label))
          : [h('p', { className: 'muted' }, t('Nie ma takiego bloku.'))]),
      );
    };
    search.oninput = draw;
    search.onkeydown = (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        const [info] = found();
        if (info) put(info);
      }
    };
    draw();
    openMenu(button, [h('div', { className: 'ed-seek' }, search), list]);
  }
  const gaps = startGaps(editor, {
    stage: $('.ed-stage'),
    closed: (node) => CLOSED.has(node.type.name),
    busy: () => !popup.hidden && !!anchor?.closest('.ed-gap'),
    choose: chooseBlock,
  });
  $('.ed-stage').append(bar);
  bar.addEventListener('mousedown', (event) => {
    if (!(event.target as Element).closest('.grip, input')) event.preventDefault();
  });
  const divider = (): HTMLElement => h('i', { className: 'ed-divider' });
  const mark = (name: string, label: string, type: string): HTMLButtonElement =>
    tool(name, label, () => editor.chain().focus().toggleMark(type).run(), editor.isActive(type));

  /** A footnote where the caret is, or the one that is chosen. */
  function footnote(): HTMLButtonElement {
    const button = tool('notes', t('Przypis'), () => editNote(button));
    return button;
  }
  function editNote(button: Element): void {
    const { selection } = editor.state;
    const present =
      selection instanceof NodeSelection && selection.node.type.name === 'footnote' ? (selection.node.attrs.text as string) : '';
    const input = h('textarea', {
      value: present,
      rows: 3,
      placeholder: t('Treść przypisu, także z adresem źródła'),
      'aria-label': t('Treść przypisu'),
    });
    const done = (value: string): void => {
      closeMenu();
      const chain = editor.chain().focus();
      if (value.trim()) chain.insertContent({ type: 'footnote', attrs: { text: value.trim() } }).run();
      else if (present) chain.deleteSelection().run();
    };
    openMenu(button, [
      h(
        'div',
        { className: 'ed-link ed-note' },
        input,
        h('button', { type: 'button', className: 'primary', onclick: () => done(input.value) }, t('Zapisz')),
        ...(present ? [h('button', { type: 'button', className: 'plain', onclick: () => done('') }, t('Usuń'))] : []),
      ),
    ]);
    input.focus();
  }
  mount.addEventListener('dblclick', (event) => {
    const mark = (event.target as Element).closest('sup.note');
    if (mark) editNote(mark);
  });

  /** Special characters and emoji, put where the caret is. */
  function sign(): HTMLButtonElement {
    const button: HTMLButtonElement = tool('sign', t('Znaki specjalne i emoji'), () =>
      openMenu(
        button,
        signs((text) => {
          closeMenu();
          editor.chain().focus().insertContent({ type: 'text', text }).run();
        }),
      ),
    );
    return button;
  }
  /** Tools for several blocks at once. */
  function drawMany(selection: Blocks): void {
    const count = selection.$to.index() - selection.$from.index();
    const { parent } = selection.$from;
    const grip = h('button', {
      type: 'button',
      className: 'tool grip',
      icon: 'grip',
      'aria-label': t('Przeciągnij'),
      'data-tip': t('Przeciągnij'),
      draggable: true,
    });
    grip.addEventListener('dragstart', (event) => {
      event.dataTransfer!.setData('text/html', '<p></p>');
      event.dataTransfer!.effectAllowed = 'move';
      event.dataTransfer!.setDragImage(editor.view.nodeDOM(selection.from) as HTMLElement, 0, 0);
      editor.view.dragging = { slice: selection.content(), move: true };
    });
    grip.addEventListener('dragend', () => {
      editor.view.dragging = null;
    });
    const groups = parent.canReplaceWith(selection.$from.index(), selection.$to.index(), editor.schema.nodes.group);
    const more = h('button', {
      type: 'button',
      className: 'tool',
      icon: 'more',
      'aria-label': t('Więcej'),
      'data-tip': t('Więcej'),
      onclick: () =>
        openMenu(more, [
          entry('copy', t('Kopiuj'), () => {
            editor.view.focus();
            document.execCommand('copy');
          }),
          entry('copy', t('Powiel'), duplicate),
          ...(groups ? [entry('group', t('Zgrupuj'), group)] : []),
          entry('trash', t('Usuń'), remove, true),
        ]),
    });
    bar.replaceChildren(
      h('span', { className: 'ed-count', role: 'status' }, t('Bloki: {count}', { count })),
      grip,
      tool('up', t('Przesuń w górę'), () => move(-1)),
      tool('down', t('Przesuń w dół'), () => move(1)),
      divider(),
      tool('plus', t('Zaznacz też następny blok'), more_),
      more,
    );
  }
  function drawBar(unit: Unit): void {
    const { node, pos } = unit;
    const name = node.type.name;
    const info = about(node);
    const path = units(editor.state);
    const parts: Node[] = [];
    if (path.length > 1)
      parts.push(
        tool('up', t('Zaznacz: {label}', { label: about(path.at(-2)!.node).label }), () => select(path.at(-2)!.pos)),
        divider(),
      );
    const convertible = ['paragraph', 'heading', 'bulletList', 'orderedList', 'blockquote', 'codeBlock'].includes(name);
    const kind = h('button', {
      type: 'button',
      className: 'tool kind',
      icon: name === 'heading' ? `h${node.attrs.level}` : info.icon,
      'aria-label': `${info.label}${convertible ? t(', zmień rodzaj') : ''}`,
      'data-tip': info.label,
      disabled: !convertible,
      onclick: () =>
        openMenu(
          kind,
          turnInto.map((item) => entry(item.icon, item.label, item.run)),
        ),
    });
    const grip = h('button', {
      type: 'button',
      className: 'tool grip',
      icon: 'grip',
      'aria-label': t('Zaznacz cały blok albo przeciągnij'),
      'data-tip': t('Zaznacz cały blok albo przeciągnij'),
      draggable: true,
    });
    grip.addEventListener('dragstart', (event) => {
      const selection = NodeSelection.create(editor.state.doc, pos);
      editor.view.dispatch(editor.state.tr.setSelection(selection));
      event.dataTransfer!.setData('text/html', '<p></p>');
      event.dataTransfer!.effectAllowed = 'move';
      const dom = editor.view.nodeDOM(pos) as HTMLElement;
      event.dataTransfer!.setDragImage(dom, 0, 0);
      editor.view.dragging = { slice: new Slice(Fragment.from(node), 0, 0), move: true };
    });
    carry(editor, grip, pos, { scroller, stage: $('.ed-stage') });
    grip.addEventListener('dragend', () => {
      editor.view.dragging = null;
    });
    grip.addEventListener('click', () => together(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, pos))));
    parts.push(
      kind,
      grip,
      tool('up', t('Przesuń w górę'), () => move(-1)),
      tool('down', t('Przesuń w dół'), () => move(1)),
    );
    if (['paragraph', 'heading', 'image', 'cover', 'buttons', 'group'].includes(name)) {
      const align = h('button', {
        type: 'button',
        className: 'tool',
        icon: `align-${node.attrs.align ?? 'left'}`,
        'aria-label': t('Wyrównanie'),
        'data-tip': t('Wyrównanie'),
        onclick: () =>
          openMenu(align, [
            entry('align-left', t('Do lewej'), () => set({ align: null })),
            entry('align-center', t('Do środka'), () => set({ align: 'center' })),
            entry('align-right', t('Do prawej'), () => set({ align: 'right' })),
          ]),
      });
      parts.push(divider(), align);
    }
    if (
      ['paragraph', 'heading', 'bulletList', 'orderedList', 'blockquote', 'table', 'image'].includes(name) &&
      !(editor.state.selection instanceof NodeSelection)
    ) {
      const link = tool('link', t('Odnośnik (Ctrl+K)'), () => editLink(link), editor.isActive('link'));
      link.dataset.link = '';
      parts.push(
        divider(),
        mark('bold', t('Pogrubienie'), 'bold'),
        mark('italic', t('Kursywa'), 'italic'),
        mark('underline', t('Podkreślenie'), 'underline'),
        mark('strike', t('Przekreślenie'), 'strike'),
        mark('code', t('Kod w tekście'), 'code'),
        link,
        footnote(),
        sign(),
      );
    }
    const swap = (kindOf: string): HTMLButtonElement =>
      h(
        'button',
        {
          type: 'button',
          className: 'tool text',
          onclick: async () => {
            const [item] = await tools.pickMedia(kindOf);
            if (item?.url) set({ src: item.url, alt: item.label });
          },
        },
        node.attrs.src ? t('Zmień') : t('Wybierz obraz'),
      );
    if (['image', 'cover', 'mediaText'].includes(name)) parts.push(divider(), swap('image/'));
    if (name === 'gallery')
      parts.push(
        divider(),
        h(
          'button',
          {
            type: 'button',
            className: 'tool text',
            onclick: async () => {
              const items = await tools.pickMedia('image/', true);
              if (items.length)
                set({
                  images: [...node.attrs.images, ...items.filter((item) => item.url).map((item) => ({ src: item.url, alt: item.label }))],
                });
            },
          },
          t('Dodaj obrazy'),
        ),
      );
    if (name === 'button') {
      const link = tool('link', t('Adres przycisku'), () => linkMenu(link, node.attrs.href, (href) => set({ href })), !!node.attrs.href);
      parts.push(divider(), link);
    }
    if (name === 'buttons' || name === 'button')
      parts.push(
        h(
          'button',
          {
            type: 'button',
            className: 'tool text',
            onclick: () => {
              const host = name === 'button' ? path.at(-2)! : unit;
              const at = host.pos + host.node.nodeSize - 1;
              const tr = editor.state.tr.insert(at, editor.schema.nodes.button.create());
              editor.view.dispatch(tr.setSelection(TextSelection.create(tr.doc, at + 1)));
              editor.view.focus();
            },
          },
          t('Dodaj przycisk'),
        ),
      );
    if (name === 'columns' || name === 'column')
      parts.push(
        divider(),
        h(
          'button',
          {
            type: 'button',
            className: 'tool text',
            onclick: () => {
              const host = name === 'column' ? path.at(-2)! : unit;
              if (host.node.childCount < 6)
                editor.view.dispatch(
                  editor.state.tr.insert(host.pos + host.node.nodeSize - 1, editor.schema.nodes.column.createAndFill()!),
                );
            },
          },
          t('Dodaj kolumnę'),
        ),
      );
    const host = path.find((item) => item.node.type.name === 'faq');
    if (host)
      parts.push(
        divider(),
        h(
          'button',
          {
            type: 'button',
            className: 'tool text',
            onclick: () => {
              const at = host.pos + host.node.nodeSize - 1;
              const tr = editor.state.tr.insert(at, editor.schema.nodes.details.createAndFill()!);
              editor.view.dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(at + 2))));
              editor.view.focus();
            },
          },
          t('Dodaj pytanie'),
        ),
      );
    if (name === 'table') {
      const cells = h(
        'button',
        {
          type: 'button',
          className: 'tool text',
          onclick: () =>
            openMenu(cells, [
              entry('plus', t('Wiersz poniżej'), () => editor.chain().focus().addRowAfter().run()),
              entry('plus', t('Kolumna po prawej'), () => editor.chain().focus().addColumnAfter().run()),
              entry('table', t('Wiersz nagłówka'), () => editor.chain().focus().toggleHeaderRow().run()),
              entry('group', t('Scal lub podziel komórki'), () => editor.chain().focus().mergeOrSplit().run()),
              entry('trash', t('Usuń wiersz'), () => editor.chain().focus().deleteRow().run(), true),
              entry('trash', t('Usuń kolumnę'), () => editor.chain().focus().deleteColumn().run(), true),
            ]),
        },
        t('Komórki'),
      );
      parts.push(cells);
    }
    const more = h('button', {
      type: 'button',
      className: 'tool',
      icon: 'more',
      'aria-label': t('Więcej'),
      'data-tip': t('Więcej'),
      onclick: () =>
        openMenu(more, [
          entry('copy', t('Powiel'), duplicate),
          entry('up', t('Dodaj przed'), () => addNear(true)),
          entry('down', t('Dodaj po'), () => addNear(false)),
          entry('plus', t('Zaznacz też następny blok'), more_),
          ...(name in PARTS
            ? []
            : unit.node.attrs.block === 'pattern'
              ? [entry('blocks', t('Zamień na zwykłe bloki'), () => void detachPattern(unit))]
              : [entry('blocks', t('Zapisz jako wzór'), () => savePattern(more))]),
          ...(['group', 'callout', 'cover', 'howto', 'timeline'].includes(name)
            ? [entry('group', t('Rozgrupuj'), ungroup)]
            : name in PARTS
              ? []
              : [entry('group', t('Zgrupuj'), group)]),
          entry('trash', t('Usuń'), remove, true),
        ]),
    });
    parts.push(divider(), more);
    bar.replaceChildren(...parts);
  }
  const editLink = (button: Element): void =>
    linkMenu(button, editor.getAttributes('link').href ?? '', (href) => {
      const chain = editor.chain().focus().extendMarkRange('link');
      if (!href) chain.unsetLink().run();
      else if (editor.state.selection.empty && !editor.isActive('link'))
        chain.insertContent({ type: 'text', text: href, marks: [{ type: 'link', attrs: { href } }] }).run();
      else chain.setLink({ href }).run();
    });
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
  let used = false;
  function place(): void {
    const { selection } = editor.state;
    const unit =
      selection instanceof Blocks
        ? { pos: selection.from, last: selection.to - selection.$to.nodeBefore!.nodeSize, size: selection.to - selection.from }
        : ((one) => one && { pos: one.pos, last: one.pos, size: one.node.nodeSize })(current(editor.state));
    const dom = unit && (editor.view.nodeDOM(unit.pos) as HTMLElement | null);
    bar.hidden = !used || !dom?.getBoundingClientRect || mount.hidden;
    if (bar.hidden) return void gaps.around(null);
    const base = $('.ed-stage').getBoundingClientRect();
    const box = dom!.getBoundingClientRect();
    const bottom = (editor.view.nodeDOM(unit!.last) as HTMLElement).getBoundingClientRect().bottom;
    const view = scroller.getBoundingClientRect();
    // A block that has been scrolled away takes its tools along.
    if (bottom < view.top - 8 || box.top > view.bottom) {
      bar.hidden = true;
      return void gaps.around(null);
    }
    // The line above the block stays free, so the tools stand a little higher over it.
    const room = editor.isEditable && gaps.around(unit!.pos, unit!.size) ? 30 : 10;
    bar.style.top = `${Math.min(Math.max(box.top - bar.offsetHeight - room, view.top + 8), Math.max(bottom, view.top) + 8) - base.top}px`;
    bar.style.left = `${Math.max(8, Math.min(box.left - base.left, base.width - bar.offsetWidth - 8))}px`;
  }

  /** Opens the list of blocks at the first or the last line around the block. The lines are drawn a frame after the cursor moves, so they are put in place first. */
  function addBeside(end: 0 | -1): void {
    place();
    [...document.querySelectorAll<HTMLElement>('.ed-gap:not([hidden], [aria-hidden]) .ed-add')].at(end)?.click();
  }

  /* Formatting of a selected text, right under it */
  const INKS = { '': t('Domyślny'), muted: t('Stonowany'), accent: t('Główny'), light: t('Biały'), dark: t('Ciemny') };
  const bubble = h('div', { className: 'ed-bar ed-bubble', role: 'toolbar', 'aria-label': t('Formatowanie zaznaczenia'), hidden: true });
  $('.ed-stage').append(bubble);
  bubble.addEventListener('mousedown', (event) => event.preventDefault());
  let pointing = false;
  mount.addEventListener('pointerdown', () => {
    pointing = true;
  });
  document.addEventListener('pointerup', () => {
    if (pointing) {
      pointing = false;
      refresh();
    }
  });
  function drawBubble(): void {
    const { selection } = editor.state;
    const formats =
      selection instanceof TextSelection &&
      !selection.empty &&
      selection.$from.parent.inlineContent &&
      selection.$from.parent.type.spec.marks !== '';
    const keep = !popup.hidden && !!anchor && bubble.contains(anchor);
    bubble.hidden = !formats || pointing || mount.hidden || !(editor.isFocused || keep || bubble.contains(document.activeElement));
    if (bubble.hidden || keep) return;
    const current = editor.getAttributes('textColor').ink ?? '';
    const color = h('button', {
      type: 'button',
      className: 'tool',
      icon: 'theme',
      'aria-label': t('Kolor tekstu'),
      'data-tip': t('Kolor tekstu'),
      'aria-pressed': String(!!current),
      onclick: () =>
        openMenu(color, [
          h(
            'div',
            { className: 'swatches', role: 'group', 'aria-label': t('Kolor tekstu') },
            ...Object.entries(INKS).map(([key, title]) =>
              h('button', {
                type: 'button',
                className: `swatch s-${key || 'none'}`,
                'aria-label': title,
                'data-tip': title,
                'aria-pressed': String(current === key),
                onclick: () => {
                  closeMenu();
                  const chain = editor.chain().focus();
                  if (key) chain.setMark('textColor', { ink: key }).run();
                  else chain.unsetMark('textColor').run();
                },
              }),
            ),
          ),
        ]),
    });
    const link = tool('link', t('Odnośnik (Ctrl+K)'), () => editLink(link), editor.isActive('link'));
    const again: HTMLButtonElement = tool('sparkles', t('Napisz inaczej'), () =>
      openMenu(
        again,
        writer!.ways.map((way) =>
          h(
            'button',
            {
              type: 'button',
              onclick: () => {
                closeMenu();
                way.run();
              },
            },
            way.label,
          ),
        ),
      ),
    );
    bubble.replaceChildren(
      ...(writer ? [again] : []),
      ...(remarks
        ? [
            tool('note', t('Dodaj uwagę do fragmentu (Ctrl+Alt+M)'), () => {
              bubble.hidden = true;
              remarks.ask();
            }),
          ]
        : []),
      mark('bold', t('Pogrubienie'), 'bold'),
      mark('italic', t('Kursywa'), 'italic'),
      mark('underline', t('Podkreślenie'), 'underline'),
      link,
      color,
      tool('clear', t('Wyczyść formatowanie'), () => editor.chain().focus().unsetAllMarks().run()),
    );
    const base = $('.ed-stage').getBoundingClientRect();
    const start = editor.view.coordsAtPos(selection.from);
    const end = editor.view.coordsAtPos(selection.to);
    bubble.style.top = `${end.bottom - base.top + 10}px`;
    bubble.style.left = `${Math.max(8, Math.min((start.top === end.top ? (start.left + end.left) / 2 : end.left) - base.left - bubble.offsetWidth / 2, base.width - bubble.offsetWidth - 8))}px`;
  }

  /* Settings of the current block */
  const row = (label: string, control: HTMLElement, help?: string): HTMLElement => {
    const id = `b-${label.replace(/\W+/g, '-')}`;
    if (/INPUT|SELECT|TEXTAREA/.test(control.tagName)) control.id = id;
    return h('div', {}, h('label', { className: 'label', htmlFor: id }, label), control, ...(help ? [h('small', {}, help)] : []));
  };
  const text = (label: string, value: string, save: (value: string) => void, props: Record<string, any> = {}): HTMLElement => {
    const input = h('input', { type: 'text', value: value ?? '', ...props });
    input.onchange = () => save(input.value.trim());
    return row(label, input, props.help);
  };
  const choice = (
    label: string,
    value: string | null,
    options: Record<string, string>,
    save: (value: string | null) => void,
  ): HTMLElement =>
    h(
      'div',
      {},
      h('span', { className: 'label' }, label),
      h(
        'div',
        { className: 'segments', role: 'group', 'aria-label': label },
        ...Object.entries(options).map(([key, title]) =>
          h('button', { type: 'button', 'aria-pressed': String((value ?? '') === key), onclick: () => save(key || null) }, title),
        ),
      ),
    );
  const switcher = (label: string, value: boolean, save: (value: boolean) => void): HTMLElement => {
    const input = h('input', { type: 'checkbox', checked: value });
    input.onchange = () => save(input.checked);
    return h('label', { className: 'toggle' }, input, label);
  };
  const swatches = (
    label: string,
    value: string | null,
    options: Record<string, string>,
    save: (value: string | null) => void,
  ): HTMLElement =>
    h(
      'div',
      {},
      h('span', { className: 'label' }, label),
      h(
        'div',
        { className: 'swatches', role: 'group', 'aria-label': label },
        ...Object.entries(options).map(([key, title]) =>
          h('button', {
            type: 'button',
            className: `swatch s-${key || 'none'}`,
            'aria-label': title,
            'data-tip': title,
            'aria-pressed': String((value ?? '') === key),
            onclick: () => save(key || null),
          }),
        ),
      ),
    );
  function fieldControl(field: Field, value: any, save: (value: any) => void): HTMLElement {
    const now = value ?? field.default ?? '';
    if (field.type === 'toggle') return switcher(field.label, !!now, save);
    if (field.type === 'checkbox') {
      const chosen: string[] = Array.isArray(value) ? value : (field.default ?? []);
      const list = h(
        'div',
        { className: 'choices', role: 'group', 'aria-label': field.label },
        ...Object.entries(field.options ?? {}).map(([key, title]) => {
          const input = h('input', { type: 'checkbox', checked: chosen.includes(key) });
          input.onchange = () => save(Object.keys(field.options!).filter((item) => (item === key ? input.checked : chosen.includes(item))));
          return h('label', {}, input, title);
        }),
      );
      return h(
        'div',
        {},
        h('span', { className: 'label' }, field.label),
        Object.keys(field.options ?? {}).length ? list : h('small', {}, t('Ten typ nie ma pól do wyboru.')),
        ...(field.help ? [h('small', {}, field.help)] : []),
      );
    }
    const control =
      field.type === 'select' || field.type === 'term'
        ? h(
            'select',
            {},
            ...(field.required ? [] : [h('option', { value: '' }, t('Wszystkie'))]),
            ...Object.entries(field.options ?? {}).map(([key, title]) => h('option', { value: key, selected: String(now) === key }, title)),
          )
        : field.type === 'textarea' || field.type === 'code'
          ? h('textarea', { value: now, rows: 7, className: field.type === 'code' ? 'code' : '', spellcheck: field.type !== 'code' })
          : h('input', {
              type: field.type === 'number' ? 'number' : field.type === 'color' ? 'color' : 'text',
              value: now,
              min: field.min ?? '',
              max: field.max ?? '',
              placeholder: field.placeholder ?? '',
            });
    control.addEventListener('change', () =>
      save(field.type === 'number' || field.type === 'term' ? Number(control.value) || null : control.value),
    );
    if (!field.pick) return row(field.label, control, field.help);
    const choose = h(
      'button',
      {
        type: 'button',
        onclick: async () => {
          const [item] = await tools.pickMedia(field.pick!);
          if (item?.url) {
            control.value = item.url;
            save(item.url);
          }
        },
      },
      t('Wybierz z biblioteki'),
    );
    return h('div', { className: 'fields' }, row(field.label, control, field.help), choose);
  }
  const section = (title: string, ...items: HTMLElement[]): HTMLElement =>
    h(
      'details',
      { className: 'ed-section', open: title !== t('Zaawansowane') },
      h('summary', {}, title),
      h('div', { className: 'fields' }, ...items),
    );
  /* Settings for a tablet and a phone */
  type Device = 'desktop' | 'tablet' | 'phone';
  let device: Device = 'desktop';
  const WIDTHS: Record<Device, number> = { desktop: Infinity, tablet: 820, phone: 390 };
  const queries = new Map<CSSMediaRule, string>();
  /** Shows the text as on another screen: narrower, with the rules of the theme for that width working as if the window had it. */
  function lookAs(next: Device): void {
    device = next;
    $('.canvas').style.maxWidth = next === 'desktop' ? '' : `${WIDTHS[next]}px`;
    $('.canvas').dataset.device = next;
    if (!queries.size) {
      // Rules of the panel itself stay as they are; only those of the theme and of blocks follow the chosen width.
      const mine = (rule: CSSMediaRule): boolean =>
        [...rule.cssRules].some(
          (inner) => inner instanceof CSSStyleRule && /\.(?:block-|phone-|tablet-|wide-hide)/.test(inner.selectorText),
        );
      const collect = (rules: CSSRuleList, whole: boolean): void => {
        for (const rule of rules) {
          if (rule instanceof CSSMediaRule && /\bwidth\b|-width/.test(rule.media.mediaText) && (whole || mine(rule)))
            queries.set(rule, rule.media.mediaText);
          if (rule instanceof CSSImportRule && rule.styleSheet) collect(rule.styleSheet.cssRules, whole);
        }
      };
      for (const sheet of document.styleSheets)
        try {
          collect(sheet.cssRules, sheet.ownerNode instanceof HTMLElement && sheet.ownerNode.id === 'theme-editor');
        } catch {
          /* A sheet of another server cannot be read; it stays as it is. */
        }
    }
    for (const [rule, text] of queries) {
      const [most, least] = [
        /(?:max-width:|width\s*<=?)\s*([\d.]+)px/.exec(text)?.[1],
        /(?:min-width:|width\s*>=?)\s*([\d.]+)px/.exec(text)?.[1],
      ].map((one) => (one ? Number(one) : undefined));
      rule.media.mediaText =
        next === 'desktop'
          ? text
          : (most === undefined || WIDTHS[next] <= most) && (least === undefined || WIDTHS[next] >= least)
            ? 'all'
            : 'not all';
    }
    drawSide(current(editor.state));
  }
  const ownOn = (attrs: Record<string, any>, name: string): string =>
    new RegExp(`(?:^| )${device}-${name}-([a-z0-9]+)`).exec(attrs.on ?? '')?.[1] ?? '';
  const setOn = (attrs: Record<string, any>, name: string, value: string | null): void =>
    set({
      on:
        [
          ...String(attrs.on ?? '')
            .split(' ')
            .filter(
              (item) =>
                item && !(value === null || value === '' ? item.startsWith(`${device}-${name}`) : item.startsWith(`${device}-${name}-`)),
            ),
          ...(value ? [name === 'hide' ? `${device}-hide` : `${device}-${name}-${value}`] : []),
        ].join(' ') || null,
    });
  function deviceControls(name: string, attrs: Record<string, any>): HTMLElement[] {
    const as = t('Bez zmian');
    const pick = (label: string, key: string, options: Record<string, string>): HTMLElement =>
      choice(label, ownOn(attrs, key), { '': as, ...options }, (value) => setOn(attrs, key, value));
    const text = ['paragraph', 'heading'].includes(name);
    const list = [
      switcher(
        device === 'phone' ? t('Ukryj na telefonie') : t('Ukryj na tablecie'),
        new RegExp(`(?:^| )${device}-hide`).test(attrs.on ?? ''),
        (value) => setOn(attrs, 'hide', value ? 'yes' : null),
      ),
    ];
    if (!['spacer', 'horizontalRule', 'dynamic', 'embed', 'video'].includes(name))
      list.push(pick(t('Wyrównanie'), 'align', { left: t('Lewo'), center: t('Środek'), right: t('Prawo') }));
    if (text)
      list.push(
        pick(t('Wielkość tekstu'), 'size', { sm: 'S', md: 'M', lg: 'L', xl: 'XL' }),
        swatches(
          t('Kolor tekstu'),
          ownOn(attrs, 'ink'),
          { '': as, text: t('Domyślny'), muted: t('Stonowany'), accent: t('Główny'), light: t('Biały'), dark: t('Ciemny') },
          (value) => setOn(attrs, 'ink', value),
        ),
      );
    if (text || ['group', 'cover', 'column'].includes(name))
      list.push(
        swatches(
          t('Tło'),
          ownOn(attrs, 'bg'),
          {
            '': as,
            none: t('Brak'),
            band: t('Jasne'),
            accent: t('Główne'),
            dark: t('Ciemne'),
            sun: t('Żółte'),
            coral: t('Koralowe'),
            mint: t('Miętowe'),
          },
          (value) => setOn(attrs, 'bg', value),
        ),
      );
    if (['group', 'cover'].includes(name)) list.push(pick(t('Odstęp wewnątrz'), 'pad', { none: t('Brak'), s: 'S', m: 'M', l: 'L' }));
    if (['gallery', 'columns'].includes(name)) list.push(pick(t('Kolumny'), 'cols', { 1: '1', 2: '2', 3: '3', 4: '4' }));
    if (['spacer', 'cover'].includes(name)) list.push(pick(t('Wysokość'), 'height', { s: t('Mała'), m: t('Średnia'), l: t('Duża') }));
    if (name === 'mediaText') list.push(pick(t('Najpierw'), 'first', { image: t('Obraz'), text: t('Tekst') }));
    if (!(name in PARTS) && !['spacer', 'paragraph'].includes(name))
      list.push(pick(t('Szerokość'), 'width', { text: t('Tekst'), wide: t('Szeroka'), full: t('Pełna') }));
    return list;
  }
  const devices = (): HTMLElement =>
    h(
      'div',
      { className: 'segments ed-devices', role: 'group', 'aria-label': t('Ustawienia dla urządzenia') },
      ...(['desktop', 'tablet', 'phone'] as Device[]).map((key) =>
        h(
          'button',
          { type: 'button', 'aria-pressed': String(device === key), onclick: () => lookAs(key) },
          { desktop: t('Komputer'), tablet: t('Tablet'), phone: t('Telefon') }[key],
        ),
      ),
    );
  const hexOf = (color: string): string => {
    const parts = color.match(/[\d.]+/g)?.map(Number) ?? [];
    return parts.length < 3 || parts[3] === 0
      ? ''
      : `#${parts
          .slice(0, 3)
          .map((one) => Math.round(one).toString(16).padStart(2, '0'))
          .join('')}`;
  };
  /** A word of warning when the text of a block is hard to read on its background. A picture behind it cannot be judged. */
  function weakText(unit: Unit): HTMLElement[] {
    const dom = editor.view.nodeDOM(unit.pos);
    if (!(dom instanceof HTMLElement) || dom.querySelector(':scope > img')) return [];
    let back = '';
    for (let step: HTMLElement | null = dom; step && !back; step = step.parentElement) {
      if (step !== dom && step.matches('.block-cover') && step.querySelector(':scope > img')) return [];
      back = hexOf(getComputedStyle(step).backgroundColor);
    }
    const color = hexOf(getComputedStyle(dom).color);
    const value = color && back ? contrast(color, back) : 21;
    return value < 4.5
      ? [
          h(
            'p',
            { className: 'ed-weak', role: 'status' },
            t('Tekst słabo widać na tym tle: kontrast {value}:1, a potrzeba 4,5:1. Zmień kolor tekstu albo tło.', {
              value: (Math.floor(value * 10) / 10).toLocaleString(),
            }),
          ),
        ]
      : [];
  }
  function drawSide(unit: Unit | undefined): void {
    if (side.contains(document.activeElement) && document.activeElement!.matches('input:not([type=checkbox]), textarea')) return;
    if (!unit) return side.replaceChildren(h('p', { className: 'ed-none' }, t('Kliknij blok, aby zobaczyć jego ustawienia.')));
    const { node } = unit;
    const { attrs } = node;
    const name = node.type.name;
    const info = infos.find((item) => item.name === (name === 'dynamic' ? attrs.block : name));
    if (device !== 'desktop' && attrs.block !== 'pattern')
      return side.replaceChildren(
        h(
          'div',
          { className: 'ed-about' },
          h('span', { icon: about(node).icon }),
          h(
            'div',
            {},
            h('strong', {}, about(node).label),
            h(
              'p',
              {},
              device === 'phone'
                ? t('Tylko to, co na telefonie ma być inaczej.')
                : t('Tylko to, co na tablecie i telefonie ma być inaczej.'),
            ),
          ),
        ),
        devices(),
        section(device === 'phone' ? t('Na telefonie') : t('Na tablecie'), ...deviceControls(name, attrs)),
      );
    const own: HTMLElement[] = [];
    if (name === 'heading')
      own.push(choice(t('Poziom'), String(attrs.level), { 1: 'H1', 2: 'H2', 3: 'H3', 4: 'H4' }, (value) => set({ level: Number(value) })));
    if (name === 'image')
      own.push(
        choice(t('Wielkość'), attrs.shape, { small: t('Mała'), medium: t('Średnia'), '': t('Pełna') }, (shape) => set({ shape })),
        choice(t('Tekst obok'), attrs.wrap, { '': t('Nie'), left: t('Obraz z lewej'), right: t('Obraz z prawej') }, (wrap) =>
          set({ wrap, ...(wrap ? { width: null } : {}) }),
        ),
        text(t('Odnośnik obrazu'), attrs.href, (href) => set({ href: href || null }), { placeholder: t('https:// albo /strona/') }),
      );
    if (['image', 'cover', 'mediaText'].includes(name) && attrs.src)
      own.push(text(t('Opis alternatywny'), attrs.alt, (alt) => set({ alt }), { help: t('Co widać na obrazie. Puste, gdy to ozdobnik.') }));
    if (name === 'video' && attrs.src)
      own.push(
        attrs.captions
          ? h(
              'div',
              { className: 'inline' },
              h('span', {}, t('Napisy: {name}', { name: String(attrs.captions).split('/').at(-1) ?? '' })),
              h('button', { type: 'button', onclick: () => set({ captions: null }) }, t('Usuń napisy')),
            )
          : row(
              t('Napisy'),
              h(
                'button',
                {
                  type: 'button',
                  onclick: async () => {
                    const [item] = await tools.pickMedia('text/vtt');
                    if (item?.url) set({ captions: item.url });
                  },
                },
                t('Wybierz plik z napisami'),
              ),
              t('VTT albo SRT z biblioteki. Potrzebują ich osoby niesłyszące i każdy, kto ogląda bez dźwięku.'),
            ),
      );
    if ((name === 'video' || name === 'embed') && attrs.src)
      own.push(
        fieldControl(
          {
            name: 'transcript',
            label: t('Transkrypcja'),
            type: 'textarea',
            help: t('Wszystko, co słychać w nagraniu. Pokażemy ją pod filmem, zwiniętą.'),
          } as Field,
          attrs.transcript,
          (transcript) => set({ transcript }),
        ),
      );
    if (name === 'cover')
      own.push(
        choice(t('Przyciemnienie obrazu'), attrs.dim, { '': t('Brak'), 30: '30%', 50: '50%', 70: '70%' }, (dim) => set({ dim })),
        choice(t('Wysokość'), attrs.height, { '': t('Zwykła'), tall: t('Wysoka') }, (height) => set({ height })),
        ...(attrs.src ? [h('button', { type: 'button', onclick: () => set({ src: null }) }, t('Usuń obraz'))] : []),
      );
    if (name === 'mediaText')
      own.push(choice(t('Obraz po stronie'), attrs.side, { '': t('Lewej'), right: t('Prawej') }, (value) => set({ side: value })));
    if (name === 'gallery')
      own.push(
        choice(t('Kolumny'), attrs.cols, { 2: '2', 3: '3', 4: '4' }, (cols) => set({ cols })),
        h(
          'ul',
          { className: 'ed-thumbs' },
          ...attrs.images.map((item: any, index: number) =>
            h(
              'li',
              {},
              h('img', { src: item.src, alt: item.alt }),
              h('input', {
                type: 'text',
                value: item.caption ?? '',
                placeholder: t('Podpis'),
                'aria-label': t('Podpis obrazu {value}', { value: index + 1 }),
                onchange: (event: Event) => {
                  const caption = (event.target as HTMLInputElement).value.trim();
                  set({ images: attrs.images.map((other: any, at: number) => (at === index ? { ...other, caption } : other)) });
                },
              }),
              h(
                'button',
                {
                  type: 'button',
                  className: 'plain',
                  'aria-label': t('Usuń obraz {value}', { value: index + 1 }),
                  onclick: () => set({ images: attrs.images.filter((_: any, at: number) => at !== index) }),
                },
                t('Usuń'),
              ),
            ),
          ),
        ),
      );
    if (name === 'gallery')
      own.unshift(
        choice(
          t('Wygląd'),
          attrs.look,
          { '': t('Siatka'), slider: t('Karuzela'), compare: t('Przed i po'), logos: t('Logotypy') },
          (look) => set({ look }),
        ),
        ...(attrs.look === 'compare' && attrs.images.length !== 2
          ? [h('small', {}, t('Porównanie potrzebuje dokładnie dwóch zdjęć.'))]
          : []),
      );
    if (name === 'faq') own.push(choice(t('Wygląd'), attrs.look, { '': t('Lista'), tabs: t('Zakładki') }, (look) => set({ look })));
    if (name === 'table')
      own.push(
        choice(t('Wykres nad tabelą'), attrs.chart, { '': t('Brak'), bar: t('Słupki'), line: t('Linia'), pie: t('Koło') }, (chart) =>
          set({ chart }),
        ),
        ...(attrs.chart ? [h('small', {}, t('Pierwsza kolumna to nazwy, pierwszy wiersz to serie. Wykres zobaczysz na stronie.'))] : []),
        switcher(t('Goście mogą sortować'), !!attrs.sort, (value) => set({ sort: value ? 'sort' : null })),
        switcher(t('Na telefonie wiersze jako karty'), !!attrs.cards, (value) => set({ cards: value ? 'cards' : null })),
      );
    if (name === 'codeBlock')
      own.push(
        row(
          t('Język'),
          (() => {
            const list = h(
              'select',
              {},
              h('option', { value: '' }, t('Bez kolorów')),
              ...CODES.map((code) => h('option', { value: code, selected: attrs.language === code }, code)),
            );
            list.onchange = () => set({ language: list.value || null });
            return list;
          })(),
        ),
      );
    if (name === 'columns')
      own.push(
        ...(node.childCount === 2
          ? [choice(t('Proporcje'), attrs.ratio, { '': t('Równe'), left: '2 : 1', right: '1 : 2' }, (ratio) => set({ ratio }))]
          : []),
        choice(t('W pionie'), attrs.middle, { '': t('Do góry'), centered: t('Do środka') }, (middle) => set({ middle })),
      );
    if (name === 'button')
      own.push(
        text(t('Adres'), attrs.href, (href) => set({ href }), { placeholder: t('https:// albo /strona/') }),
        choice(t('Wygląd'), attrs.look, { '': t('Pełny'), outline: t('Obrys') }, (look) => set({ look })),
        switcher(t('Otwieraj w nowej karcie'), attrs.blank, (blank) => set({ blank })),
      );
    if (name === 'callout')
      own.push(
        choice(t('Rodzaj'), attrs.tone, { '': t('Informacja'), warning: t('Uwaga'), success: t('Sukces') }, (tone) => set({ tone })),
      );
    if (name === 'spacer')
      own.push(choice(t('Wysokość'), attrs.height, { s: t('Mała'), '': t('Średnia'), l: t('Duża') }, (height) => set({ height })));
    if (name === 'dynamic')
      own.push(
        ...(dynamic.find((item) => item.name === attrs.block)?.fields ?? []).map(
          (field: Field & { lists?: Record<string, Record<string, string>> }) =>
            fieldControl(
              field.lists ? { ...field, options: field.lists[attrs.data.type ?? 'post'] ?? {} } : field,
              attrs.data[field.name],
              (value) => set({ data: { ...current(editor.state)!.node.attrs.data, [field.name]: value } }),
            ),
        ),
      );
    const placed = attrs.block === 'pattern';
    const boxed = ['group', 'cover', 'column', 'paragraph', 'heading'].includes(name);
    const look: HTMLElement[] = [];
    if (['paragraph', 'heading'].includes(name))
      look.push(
        choice(t('Wielkość tekstu'), attrs.size, { sm: 'S', '': 'M', lg: 'L', xl: 'XL' }, (size) => set({ size })),
        swatches(
          t('Kolor tekstu'),
          attrs.ink,
          { '': t('Domyślny'), muted: t('Stonowany'), accent: t('Główny'), light: t('Biały'), dark: t('Ciemny') },
          (ink) => set({ ink }),
        ),
      );
    if (boxed)
      look.push(
        swatches(
          t('Tło'),
          attrs.bg,
          {
            '': t('Brak'),
            band: t('Jasne'),
            accent: t('Główne'),
            dark: t('Ciemne'),
            sun: t('Żółte'),
            coral: t('Koralowe'),
            mint: t('Miętowe'),
          },
          (bg) => set({ bg }),
        ),
      );
    if (['group', 'cover'].includes(name))
      look.push(choice(t('Odstęp wewnątrz'), attrs.pad, { '': t('Brak'), s: 'S', m: 'M', l: 'L' }, (pad) => set({ pad })));
    // A place of a pattern takes its look from the pattern.
    if (!placed && !(name in PARTS) && !['spacer', 'paragraph'].includes(name))
      look.push(choice(t('Szerokość'), attrs.width, { '': t('Tekst'), wide: t('Szeroka'), full: t('Pełna') }, (width) => set({ width })));
    if (!placed && !(name in PARTS) && name !== 'spacer')
      look.push(
        row(
          t('Pojawianie się przy przewijaniu'),
          (() => {
            const list = h(
              'select',
              {},
              ...Object.entries({
                '': t('Bez ruchu'),
                fade: t('Rozjaśnienie'),
                up: t('Od dołu'),
                left: t('Z lewej'),
                right: t('Z prawej'),
                zoom: t('Powiększenie'),
              }).map(([key, title]) => h('option', { value: key, selected: (attrs.move ?? '') === key }, title)),
            );
            list.onchange = () => set({ move: list.value || null });
            return list;
          })(),
        ),
      );
    side.replaceChildren(
      h(
        'div',
        { className: 'ed-about' },
        h('span', { icon: about(node).icon }),
        h('div', {}, h('strong', {}, about(node).label), ...(info?.description ? [h('p', {}, info.description)] : [])),
      ),
      ...(placed ? [] : [devices()]),
      ...weakText(unit),
      ...(own.length ? [section(t('Ustawienia'), ...own)] : []),
      ...(look.length ? [section(t('Wygląd'), ...look)] : []),
      ...(placed
        ? []
        : [
            section(
              t('Zaawansowane'),
              switcher(t('Ukryj na komputerze'), / wide-hide /.test(` ${attrs.on ?? ''} `), (value) =>
                set({
                  on:
                    [
                      ...String(attrs.on ?? '')
                        .split(' ')
                        .filter((item) => item && item !== 'wide-hide'),
                      ...(value ? ['wide-hide'] : []),
                    ].join(' ') || null,
                }),
              ),
              text(
                t('Kotwica'),
                attrs.anchor,
                (anchorName) => set({ anchor: anchorName.replace(/\s+/g, '-').replace(/[^\w-]/g, '') || null }),
                { help: t('Nazwa, do której prowadzi odnośnik #nazwa.') },
              ),
              text(t('Klasy CSS'), attrs.extra, (extra) => set({ extra: extra || null })),
            ),
          ]),
    );
  }

  /* Left panel: inserter and outline */
  let mode: 'add' | 'patterns' | 'outline' | 'bin' | 'style' | null = null;
  const spoken = (): string =>
    document.querySelector<HTMLSelectElement>('#language')?.value || $('.canvas').lang || document.documentElement.lang;
  // The dictionary of the browser follows the language of the entry.
  document.querySelector('#language')?.addEventListener('change', () => {
    $('.canvas').lang = spoken();
  });
  const style = startStyle(editor, { language: spoken, toast: tools.toast });
  const voice = startVoice(editor, { language: spoken, toast: tools.toast });
  const finding = startFinding(editor, $('.ed-stage'));
  const bin = startBin(editor, $('.ed').dataset.user ?? '', location.pathname, () => {
    if (mode === 'bin') drawLeft();
  });
  function openLeft(next: typeof mode): void {
    if (writing !== 'visual') return;
    mode = mode === next ? null : next;
    left.hidden = !mode;
    for (const button of document.querySelectorAll<HTMLElement>('[data-left]'))
      button.setAttribute('aria-pressed', String(button.dataset.left === mode || (button.dataset.left === 'add' && mode === 'patterns')));
    drawLeft();
    if (mode === 'add') left.querySelector('input')?.focus();
  }
  interface Pattern {
    id: number;
    label: string;
    html: string;
  }
  const shared = (id: number): string => `<div class="block-dynamic" data-block="pattern" data-attrs="{&quot;id&quot;:${id}}"></div>`;
  /** Null when the list could not be read, which is not the same as an empty library. */
  const loadPatterns = async (query: Record<string, string> = {}): Promise<{ items: Pattern[]; pages: number } | null> => {
    const code = document.querySelector<HTMLSelectElement>('#language')?.value ?? '';
    try {
      const response = await fetch(at(`/admin/api/patterns?${new URLSearchParams({ ...query, ...(code ? { language: code } : {}) })}`));
      return response.ok ? await response.json() : null;
    } catch {
      return null;
    }
  };
  function ownPatterns(): HTMLElement {
    const list = h('div', {});
    const input = h('input', { type: 'search', placeholder: t('Szukaj wzoru'), 'aria-label': t('Szukaj wzoru'), hidden: true });
    const box = h('div', {}, h('h3', {}, t('Własne')), input, list);
    let turn = 0;
    const load = async (page = 1): Promise<void> => {
      const now = ++turn;
      const found = await loadPatterns({ q: input.value, page: String(page) });
      if (now !== turn) return;
      if (!found) return list.replaceChildren(h('p', { className: 'muted' }, t('Nie udało się wczytać wzorów.')));
      if (page === 1) list.replaceChildren();
      list.querySelector('[data-next]')?.remove();
      list.append(
        ...found.items.map(ownPattern),
        ...(page < found.pages
          ? [h('button', { type: 'button', 'data-next': '', onclick: () => void load(page + 1) }, t('Pokaż więcej'))]
          : []),
      );
      if (!list.children.length)
        list.append(
          h(
            'p',
            { className: 'muted' },
            input.value ? t('Nic nie znaleziono.') : t('Własny wzór zapiszesz z menu bloku: „Zapisz jako wzór”.'),
          ),
        );
      input.hidden = !input.value && found.pages < 2;
    };
    let timer = 0;
    input.oninput = () => {
      clearTimeout(timer);
      timer = window.setTimeout(() => void load(), 250);
    };
    void load();
    return box;
  }
  function sampleOf(html: string): HTMLElement {
    const sample = h('div', { className: 'canvas-sample entry-content', inert: true });
    sample.style.cssText = $('.canvas').style.cssText;
    sample.style.maxWidth = '';
    sample.innerHTML = html.replace(/<div class="block-dynamic[^>]*><\/div>/g, '<div class="block-spacer"></div>');
    return h('span', { className: 'ed-pattern-view' }, sample);
  }
  interface Ready {
    sections: { id: string; label: string; group: string; html: string }[];
    pages: { id: string; label: string; about: string; sections: string[] }[];
  }
  let shelves: Promise<Ready | null> | undefined;
  /** Ready sections and pages. Only one group is drawn at a time, because a hundred small pages would slow the panel down. */
  let shelf = '';
  function library(): HTMLElement {
    const box = h('div', { className: 'ed-library' }, h('p', { className: 'muted' }, t('Wczytuję…')));
    shelves ??= fetch(at('/admin/api/library'))
      .then((response): Promise<Ready | null> | null => (response.ok ? response.json() : null))
      .catch(() => null);
    void shelves.then((data) => {
      if (!data) {
        shelves = undefined;
        box.replaceChildren(h('p', { className: 'muted' }, t('Nie udało się wczytać wzorów.')));
        return;
      }
      const byId = new Map(data.sections.map((item) => [item.id, item]));
      const groups = [...new Set(data.sections.map((item) => item.group))];
      const search = h('input', {
        type: 'search',
        placeholder: t('Szukaj wśród {count} sekcji', { count: data.sections.length }),
        'aria-label': t('Szukaj sekcji'),
      });
      const choose = h(
        'select',
        { 'aria-label': t('Rodzaj') },
        h('option', { value: '', selected: !shelf }, t('Całe strony')),
        ...groups.map((name) => h('option', { value: name, selected: shelf === name }, name)),
      );
      const list = h('div', {});
      const one = (label: string, html: string, about = ''): HTMLElement =>
        h(
          'button',
          { type: 'button', className: 'ed-pattern', onclick: () => insert(html) },
          sampleOf(html),
          h('span', {}, label),
          ...(about ? [h('small', {}, about)] : []),
        );
      const draw = (): void => {
        const words = search.value.trim().toLowerCase();
        shelf = choose.value;
        choose.hidden = !!words;
        const sections = words
          ? data.sections.filter((item) => `${item.label} ${item.group}`.toLowerCase().includes(words)).slice(0, 20)
          : data.sections.filter((item) => item.group === shelf);
        const pages = words
          ? data.pages.filter((item) => `${item.label} ${item.about}`.toLowerCase().includes(words))
          : shelf
            ? []
            : data.pages;
        list.replaceChildren(
          ...pages.map((item) => one(item.label, item.sections.flatMap((id) => byId.get(id)?.html ?? []).join(''), item.about)),
          ...sections.map((item) => one(words ? `${item.group}: ${item.label}` : item.label, item.html)),
          ...(pages.length + sections.length ? [] : [h('p', { className: 'muted' }, t('Nic nie znaleziono.'))]),
        );
      };
      search.oninput = choose.onchange = draw;
      draw();
      box.replaceChildren(h('h3', {}, t('Gotowe sekcje i strony')), search, choose, list);
    });
    return box;
  }
  /** A saved pattern goes in as a copy with a life of its own, or as a place that always shows the pattern. */
  const ownPattern = ({ id, label, html }: Pattern): HTMLElement =>
    h(
      'div',
      { className: 'ed-pattern' },
      sampleOf(html),
      label,
      h(
        'span',
        { className: 'inline' },
        h('button', { type: 'button', onclick: () => insert(html) }, t('Wstaw kopię')),
        h(
          'button',
          { type: 'button', 'data-tip': t('Zmiana wzoru zmieni też to miejsce'), onclick: () => insert(shared(id)) },
          t('Wstaw wspólny'),
        ),
      ),
    );
  /** Asks for a name and saves the chosen block. The block itself stays as it is. */
  function savePattern(button: Element): void {
    const unit = current(editor.state);
    if (!unit) return;
    const input = h('input', { type: 'text', maxlength: 200, placeholder: t('Nazwa wzoru'), 'aria-label': t('Nazwa wzoru') });
    const save = async (): Promise<void> => {
      if (!input.value.trim()) return input.focus();
      const body = new FormData();
      body.set('title', input.value);
      body.set('html', tidy(getHTMLFromFragment(Fragment.from(unit.node), editor.schema)));
      const response = await fetch(at('/admin/api/pattern'), { method: 'POST', body }).catch(() => null);
      const data = await response?.json().catch(() => null);
      closeMenu();
      if (!response?.ok) return tools.toast(data?.error ?? t('Nie udało się zapisać. Sprawdź połączenie i spróbuj ponownie.'));
      tools.toast(data.ready ? t('Wzór jest w bibliotece, w zakładce Wzory.') : t('Wzór czeka na zatwierdzenie.'), true);
      if (mode === 'patterns') drawLeft();
    };
    input.onkeydown = (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        void save();
      }
    };
    openMenu(button, [
      h(
        'div',
        { className: 'ed-link' },
        input,
        h('button', { type: 'button', className: 'primary', onclick: () => void save() }, t('Zapisz wzór')),
      ),
    ]);
    input.focus();
  }
  /** Turns a place that shows a pattern into ordinary blocks. */
  async function detachPattern(unit: Unit): Promise<void> {
    const found = (await loadPatterns({ id: String(Number(unit.node.attrs.data?.id) || 0) }))?.items[0];
    if (!found) return tools.toast(t('Tego wzoru nie ma w bibliotece.'));
    const now = editor.state.doc.nodeAt(unit.pos);
    if (now?.eq(unit.node))
      editor
        .chain()
        .focus()
        .insertContentAt({ from: unit.pos, to: unit.pos + now.nodeSize }, found.html)
        .run();
  }
  const matches = (info: { label: string; keywords?: string }, query: string): boolean =>
    `${info.label} ${info.keywords ?? ''}`.toLowerCase().includes(query.toLowerCase().trim());
  function drawLeft(): void {
    if (!mode) return;
    if (mode === 'style') return style.draw(left);
    if (mode === 'bin') {
      const items = bin.all();
      left.replaceChildren(
        h('h2', {}, t('Usunięte bloki')),
        h('p', { className: 'muted' }, t('Bloki usunięte przez Ciebie w tej przeglądarce. Znikną po 7 dniach.')),
        ...items.map((item) =>
          h(
            'div',
            { className: 'ed-pattern' },
            sampleOf(item.html),
            item.text.slice(0, 80) || t('Blok bez tekstu'),
            h(
              'small',
              { className: 'muted' },
              new Date(item.at).toLocaleString(document.documentElement.lang, { dateStyle: 'medium', timeStyle: 'short' }),
            ),
            h(
              'button',
              {
                type: 'button',
                onclick: () => {
                  const found = bin.take(item.id);
                  if (found) insert(found.html);
                },
              },
              t('Wstaw z powrotem'),
            ),
          ),
        ),
        ...(items.length
          ? [h('button', { type: 'button', className: 'plain danger', onclick: () => bin.clear() }, t('Opróżnij'))]
          : [h('p', { className: 'muted' }, t('Nic tu nie ma.'))]),
      );
      return;
    }
    if (mode === 'outline' && sheet.on()) {
      const list = headingsOf(editor);
      const active = list.filter((item) => item.pos <= editor.state.selection.from).at(-1)?.pos;
      const least = Math.min(...list.map((item) => item.level));
      left.replaceChildren(
        h('h2', {}, t('Konspekt')),
        list.length
          ? h(
              'ul',
              { className: 'ed-tree' },
              ...list.map((item) =>
                h(
                  'li',
                  {},
                  h(
                    'button',
                    {
                      type: 'button',
                      style: `padding-left:${10 + (item.level - least) * 16}px`,
                      'aria-current': item.pos === active ? 'true' : undefined,
                      onclick: () => {
                        (editor.view.nodeDOM(item.pos) as HTMLElement | null)?.scrollIntoView({ block: 'start' });
                        editor.commands.setTextSelection(item.pos + 1);
                        editor.view.focus();
                      },
                    },
                    h('span', {}, item.text),
                  ),
                ),
              ),
            )
          : h('p', { className: 'muted' }, t('Dodaj nagłówki, a tutaj pojawi się spis rozdziałów.')),
      );
      return;
    }
    if (mode === 'outline') {
      const items: HTMLElement[] = [];
      const active = current(editor.state)?.pos;
      const walk = (parent: Block, start: number, depth: number): void =>
        parent.forEach((node, offset) => {
          const pos = start + offset;
          if (!BLOCKS.includes(node.type.name)) return walk(node, pos + 1, depth);
          const label = node.textContent.slice(0, 44);
          items.push(
            h(
              'li',
              {},
              h(
                'button',
                {
                  type: 'button',
                  icon: about(node).icon,
                  style: `padding-left:${10 + depth * 16}px`,
                  'aria-current': pos === active ? 'true' : undefined,
                  onclick: () => select(pos),
                },
                h('span', {}, label && !['columns', 'group', 'cover', 'buttons'].includes(node.type.name) ? label : about(node).label),
              ),
            ),
          );
          if (!CLOSED.has(node.type.name) && !node.isTextblock) walk(node, pos + 1, depth + 1);
        });
      walk(editor.state.doc, 0, 0);
      const words = editor.storage.characterCount.words();
      left.replaceChildren(
        h('h2', {}, t('Struktura')),
        h(
          'p',
          { className: 'muted' },
          t('Słowa: {words}. Czytanie: około {minutes} min.', { words, minutes: Math.max(1, Math.round(words / 200)) }),
        ),
        h('ul', { className: 'ed-tree' }, ...items),
      );
      return;
    }
    const tabs = h(
      'div',
      { className: 'ed-tabs', role: 'group', 'aria-label': t('Biblioteka') },
      h(
        'button',
        {
          type: 'button',
          'aria-pressed': String(mode === 'add'),
          onclick: () => {
            mode = 'add';
            drawLeft();
          },
        },
        t('Bloki'),
      ),
      h(
        'button',
        {
          type: 'button',
          'aria-pressed': String(mode === 'patterns'),
          onclick: () => {
            mode = 'patterns';
            drawLeft();
          },
        },
        t('Wzory'),
      ),
    );
    if (mode === 'patterns') {
      left.replaceChildren(tabs, ownPatterns(), library());
      return;
    }
    const list = h('div', {});
    const search = h('input', { type: 'search', placeholder: t('Szukaj bloku'), 'aria-label': t('Szukaj bloku') });
    const draw = (): void =>
      list.replaceChildren(
        ...Object.entries(CATEGORIES).flatMap(([category, title]) => {
          const found = infos.filter((info) => info.category === category && matches(info, search.value));
          return found.length
            ? [
                h('h3', {}, title),
                h(
                  'div',
                  { className: 'ed-grid' },
                  ...found.map((info) =>
                    h('button', { type: 'button', icon: info.icon, onclick: () => insert(info.html) }, h('span', {}, info.label)),
                  ),
                ),
              ]
            : [];
        }),
        ...(infos.some((info) => matches(info, search.value)) ? [] : [h('p', { className: 'muted' }, t('Nie ma takiego bloku.'))]),
      );
    search.oninput = draw;
    search.onkeydown = (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        const info = infos.find((item) => matches(item, search.value));
        if (info) insert(info.html);
      }
    };
    draw();
    left.replaceChildren(tabs, search, list);
  }

  /* Block menu opened by typing a slash in an empty paragraph */
  const slashBox = h('div', { className: 'ed-menu ed-slash', hidden: true, role: 'listbox', 'aria-label': t('Bloki') });
  document.body.append(slashBox);
  const slash = {
    found: [] as BlockInfo[],
    index: 0,
    dismissed: false,
    refresh(): void {
      const { $from, empty } = editor.state.selection;
      const query =
        empty && $from.parent.type.name === 'paragraph' ? $from.parent.textContent.match(/^\/([\p{L}\d ]{0,24})$/u)?.[1] : undefined;
      if (query === undefined) this.dismissed = false;
      this.found = query === undefined || this.dismissed ? [] : infos.filter((info) => matches(info, query)).slice(0, 8);
      this.index = Math.min(this.index, Math.max(0, this.found.length - 1));
      slashBox.hidden = !this.found.length;
      if (slashBox.hidden) {
        if (this.index >= 0 && editor.view.dom.getAttribute('aria-activedescendant')?.startsWith('slash-')) announce(editor.view.dom, null);
        this.index = 0;
        return;
      }
      slashBox.replaceChildren(
        ...this.found.map((info, index) =>
          h(
            'button',
            {
              type: 'button',
              id: `slash-${index}`,
              tabIndex: -1,
              icon: info.icon,
              role: 'option',
              'aria-selected': String(index === this.index),
              onmousedown: (event: Event) => event.preventDefault(),
              onclick: () => this.pick(info),
            },
            info.label,
          ),
        ),
      );
      announce(editor.view.dom, slashBox, `slash-${this.index}`);
      const box = editor.view.coordsAtPos($from.pos);
      slashBox.style.left = `${Math.min(box.left, innerWidth - 270)}px`;
      slashBox.style.top = `${box.bottom + slashBox.offsetHeight + 8 > innerHeight ? box.top - slashBox.offsetHeight - 8 : box.bottom + 8}px`;
    },
    pick(info: BlockInfo): void {
      const { $from } = editor.state.selection;
      editor.commands.deleteRange({ from: $from.start(), to: $from.end() });
      insert(info.html);
    },
    key(event: KeyboardEvent): boolean {
      if (slashBox.hidden) return false;
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        this.index = (this.index + (event.key === 'ArrowDown' ? 1 : -1) + this.found.length) % this.found.length;
        this.refresh();
        return true;
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        this.pick(this.found[this.index]);
        return true;
      }
      if (event.key === 'Escape') {
        this.dismissed = true;
        this.refresh();
        return true;
      }
      return false;
    },
  };

  const mentions = startMentions(() => editor);

  /* Keeping the interface in step with the document */
  let frame = 0;
  editor.on('focus', () => {
    used = true;
    $('.ed-stage').classList.add('is-used');
  });
  const refresh = (): void => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      const path = units(editor.state);
      const { selection } = editor.state;
      const unit = selection instanceof Blocks ? undefined : path.at(-1);
      if (selection instanceof Blocks) drawMany(selection);
      else if (unit) drawBar(unit);
      place();
      drawBubble();
      drawSide(unit);
      if (mode === 'outline') drawLeft();
      slash.refresh();
      mentions.refresh();
      $('.ed-path').replaceChildren(
        h('button', { type: 'button', onclick: () => $('#post-title').focus() }, t('Dokument')),
        ...(used ? path : []).map((item) => h('button', { type: 'button', onclick: () => select(item.pos) }, about(item.node).label)),
      );
      $<HTMLButtonElement>('[data-run=undo]').disabled = writing !== 'visual' || !editor.can().undo();
      $<HTMLButtonElement>('[data-run=redo]').disabled = writing !== 'visual' || !editor.can().redo();
    });
  };
  editor.on('transaction', refresh);
  editor.on('blur', refresh);
  scroller.addEventListener('scroll', place, { passive: true });
  new ResizeObserver(place).observe($('.canvas'));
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
    link: (button) => editLink(button),
    footnote: (button) => editNote(button),
    picture: () =>
      void tools.pickMedia('image/').then(([item]) => {
        if (item?.url)
          insert(
            `<figure class="block-image"><img src="${encodeURI(item.url)}" alt="${escapeHtml(item.label)}"><figcaption></figcaption></figure>`,
          );
      }),
    ask: () => remarks?.ask(),
    pick: (id) => remarks?.show(id),
    redraw: () => {
      if (mode === 'outline') drawLeft();
    },
  });
  // The contents of a long document are at hand from the start, as long as there is room for them.
  if (sheet.on() && innerWidth > 1300 && headingsOf(editor).length > 2) openLeft('outline');

  /* Writing in plain text: HTML, or Markdown for those who do not want blocks */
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
    if (mode !== 'visual' && suggest?.busy()) return tools.toast(t('Najpierw wyłącz sugerowanie i zdecyduj o sugestiach, które czekają.'));
    if (mode === 'markdown') converter ??= await import('./markdown');
    // Going through the editor brings the HTML of the other modes to one form.
    if (writing !== 'visual') await takeBack();
    writing = mode;
    [base, passed] = [output(), false];
    written = output();
    // The tools of blocks work on the visual editor, which rests while the text is written by hand.
    if (mode !== 'visual' && !left.hidden) {
      left.hidden = true;
    }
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
  const KEYS: [string, string][] = [
    ['/', t('lista bloków')],
    [`@${t('tytuł')}`, t('odnośnik do treści witryny')],
    ['## ', t('nagłówek, tyle znaków #, jaki poziom')],
    ['- ', t('lista punktowana')],
    ['1. ', t('lista numerowana')],
    ['> ', t('cytat')],
    ['``` ', t('blok kodu')],
    ['--- ', t('linia')],
    ['**x**', t('pogrubienie')],
    ['*x*', t('kursywa')],
    ['~~x~~', t('przekreślenie')],
    ['`x`', t('kod w tekście')],
    ['Shift+↑ / ↓', t('kolejne bloki do zaznaczonego')],
    ['Ctrl+Shift+V', t('wklejenie bez formatowania')],
    ['Ctrl+Alt+1…4', t('nagłówek')],
    ['Ctrl+Shift+8', t('lista punktowana')],
    ['Ctrl+Shift+7', t('lista numerowana')],
    ['Ctrl+Z', t('cofnięcie')],
    ['Ctrl+S', t('zapis')],
  ];
  const align = (value: string | null) => (): void => {
    if (['paragraph', 'heading'].includes(current(editor.state)?.node.type.name ?? '')) set({ align: value });
  };
  const level_ = (deeper: boolean) => (): void => {
    if (!editor.isActive('listItem')) return;
    const chain = editor.chain().focus();
    if (deeper) chain.sinkListItem('listItem').run();
    else chain.liftListItem('listItem').run();
  };
  const ACTIONS: Action[] = [
    { id: 'bold', label: t('pogrubienie'), keys: 'Ctrl+KeyB', run: () => editor.chain().focus().toggleBold().run() },
    { id: 'italic', label: t('kursywa'), keys: 'Ctrl+KeyI', run: () => editor.chain().focus().toggleItalic().run() },
    { id: 'underline', label: t('podkreślenie'), keys: 'Ctrl+KeyU', run: () => editor.chain().focus().toggleUnderline().run() },
    { id: 'strike', label: t('przekreślenie'), keys: 'Alt+Shift+Digit5', run: () => editor.chain().focus().toggleStrike().run() },
    {
      id: 'link',
      label: t('odnośnik'),
      keys: 'Ctrl+KeyK',
      run: () => {
        const link = bar.querySelector('[data-link]');
        if (link) editLink(link);
      },
    },
    { id: 'clear', label: t('usunięcie formatowania'), keys: 'Ctrl+Backslash', run: () => editor.chain().focus().unsetAllMarks().run() },
    { id: 'plain', label: t('zwykły tekst'), keys: 'Ctrl+Alt+Digit0', run: () => editor.chain().focus().setParagraph().run() },
    { id: 'left', label: t('do lewej'), keys: 'Ctrl+Shift+KeyL', run: align(null) },
    { id: 'center', label: t('na środek'), keys: 'Ctrl+Shift+KeyE', run: align('center') },
    { id: 'right', label: t('do prawej'), keys: 'Ctrl+Shift+KeyR', run: align('right') },
    { id: 'deeper', label: t('głębiej na liście'), keys: 'Ctrl+BracketRight', run: level_(true) },
    { id: 'shallower', label: t('płycej na liście'), keys: 'Ctrl+BracketLeft', run: level_(false) },
    { id: 'up', label: t('blok w górę'), keys: 'Alt+Shift+ArrowUp', run: () => move(-1) },
    { id: 'down', label: t('blok w dół'), keys: 'Alt+Shift+ArrowDown', run: () => move(1) },
    { id: 'block', label: t('zaznaczenie całego bloku, potem tego, w którym stoi'), keys: 'Ctrl+Alt+KeyB', run: whole },
    { id: 'before', label: t('nowy blok przed'), keys: 'Ctrl+Alt+Shift+Enter', run: () => addBeside(0) },
    { id: 'after', label: t('nowy blok po'), keys: 'Ctrl+Alt+Enter', run: () => addBeside(-1) },
    ...(remarks ? [{ id: 'remark', label: t('uwaga do zaznaczonego fragmentu'), keys: 'Ctrl+Alt+KeyM', run: () => remarks.ask() }] : []),
    { id: 'note', label: t('przypis'), keys: 'Ctrl+Alt+KeyF', run: () => editNote(bar) },
    { id: 'find', label: t('znajdź i zamień'), keys: 'Ctrl+KeyF', run: () => finding.open() },
    { id: 'replace', label: t('znajdź i zamień, drugi skrót'), keys: 'Ctrl+KeyH', run: () => finding.open() },
    { id: 'style', label: t('pisownia i styl'), keys: 'Ctrl+Alt+KeyP', run: () => openLeft('style') },
    { id: 'dictate', label: t('dyktowanie'), keys: 'Ctrl+Alt+KeyD', run: () => voice.dictate() },
    { id: 'read', label: t('czytanie na głos'), keys: 'Ctrl+Alt+KeyR', run: () => voice.read() },
    {
      id: 'count',
      label: t('liczba słów'),
      keys: 'Ctrl+Shift+KeyC',
      run: () => {
        const count = editor.storage.characterCount;
        tools.toast(t('Słowa: {words}. Znaki: {letters}.', { words: count.words(), letters: count.characters() }), true);
      },
    },
    { id: 'calm', label: t('tylko tekst'), keys: 'Alt+Shift+KeyF', run: () => calm(!desk.classList.contains('is-calm')) },
    { id: 'help', label: t('ta lista skrótów'), keys: 'Ctrl+Slash', run: () => help.showModal() },
  ];
  const keys = startKeys(ACTIONS);
  const help = h(
    'dialog',
    { className: 'ed-help', 'aria-label': t('Skróty i znaki') },
    h('h2', {}, t('Skróty i znaki')),
    h(
      'p',
      { className: 'muted' },
      t('Skróty z przyciskiem możesz zmienić. Zostaną na Twoim koncie. Backspace przywraca skrót początkowy.'),
    ),
    h('dl', { className: 'ed-keys' }, ...keys.rows()),
    h('h3', {}, t('Znaki i skróty stałe')),
    h('dl', {}, ...KEYS.map(([keys, label]) => h('div', {}, h('dt', {}, h('kbd', {}, keys)), h('dd', {}, label)))),
    h('button', { type: 'button', className: 'primary', onclick: () => help.close() }, t('Zamknij')),
  );
  document.body.append(help);
  /** Hides everything but the text. Escape or the button brings the tools back. */
  const desk = $('.ed');
  const back = h('button', { type: 'button', className: 'ed-back', hidden: true, onclick: () => calm(false) }, t('Pokaż narzędzia (Esc)'));
  desk.append(back);
  function calm(on: boolean): void {
    desk.classList.toggle('is-calm', on);
    back.hidden = !on;
    if (writing === 'visual') editor.commands.focus();
  }
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && desk.classList.contains('is-calm')) calm(false);
  });
  /** Downloads show the last saved text, and the person should know about it. */
  const fetchFile = (format: string): void => {
    if (!['', t('zapisano')].includes($('[data-state]').textContent!.trim().replace(/^- /, '')) && level === 'edit')
      tools.toast(t('Plik zawiera ostatnio zapisaną wersję.'), true);
    dispatchEvent(new CustomEvent('pressa:leave'));
    location.assign(at(`/admin/docs/${$('.ed').dataset.entry}.${format}`));
  };
  const commands: Record<string, (button: HTMLElement) => void> = {
    suggest: () => {
      if (writing !== 'visual') return tools.toast(t('Sugestie działają w edytorze wizualnym.'));
      suggest?.toggle();
    },
    sheet: () => {
      if (writing !== 'visual') return tools.toast(t('Ten widok działa w edytorze wizualnym.'));
      sheet.turn();
    },
    undo: () => editor.chain().focus().undo().run(),
    redo: () => editor.chain().focus().redo().run(),
    more: (button) =>
      openMenu(button, [
        ...(
          [
            ['visual', 'blocks', t('Edytor wizualny')],
            ['markdown', 'markdown', t('Zwykły tekst (Markdown)')],
            ['html', 'html', t('Edytor kodu')],
          ] as const
        )
          .filter(([mode]) => mode !== writing)
          .map(([mode, picture, label]) => entry(picture, label, () => void write(mode))),
        entry('copy', t('Kopiuj całą treść'), () => {
          void navigator.clipboard
            .writeText(writing === 'visual' ? output() : writing === 'html' ? area.value : notes.value)
            .then(() => tools.toast(t('Skopiowano treść.'), true));
        }),
        ...(writing === 'visual'
          ? [
              entry('search', t('Znajdź i zamień'), () => finding.open()),
              entry('check', t('Pisownia i styl'), () => {
                if (mode !== 'style') openLeft('style');
              }),
              entry('mic', t('Dyktuj'), () => voice.dictate()),
              entry('play', t('Czytaj na głos'), () => voice.read()),
              entry('trash', t('Usunięte bloki'), () => {
                if (mode !== 'bin') openLeft('bin');
              }),
            ]
          : []),
        entry('eye', t('Tylko tekst'), () => calm(true)),
        ...(people
          ? [entry('users', people.quiet() ? t('Zapowiadaj zmiany innych') : t('Nie zapowiadaj zmian innych'), () => people.turn())]
          : []),
        ...(/^\d+$/.test($('.ed').dataset.entry ?? '')
          ? [entry('file', t('Pobierz jako Word'), () => fetchFile('docx')), entry('file', t('Pobierz jako PDF'), () => fetchFile('pdf'))]
          : []),
        entry('question', t('Skróty i znaki'), () => help.showModal()),
      ]),
  };
  document.addEventListener('click', (event) => {
    const button = (event.target as Element).closest<HTMLElement>('[data-run], [data-left]');
    if (button?.dataset.left) openLeft(button.dataset.left as typeof mode);
    else if (button) commands[button.dataset.run!]?.(button);
  });
  mount.addEventListener(
    'keydown',
    (event) => {
      if (!(event.target as Element).closest('input, textarea, select')) keys.handle(event);
    },
    true,
  );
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
  area.addEventListener('pressa:load', () => {
    editor.commands.setContent(area.value);
    if (writing === 'markdown') notes.value = converter!.toMarkdown(output());
  });
  area.addEventListener('input', () => tools.touch());
  area.hidden = true;
  refresh();
  if (localStorage.getItem(REMEMBERED) === 'markdown') void write('markdown');

  if (level !== 'edit' && localStorage.getItem(REMEMBERED) !== 'markdown') $('.ed').classList.add('is-guest');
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
      if (writing !== 'visual') return;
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
  return {
    async settle() {
      if (writing === 'visual') return (await live.flush()) || null;
      // Others may write while the text is brought back, and the state has to describe exactly the text that is sent.
      for (let attempt = 0; attempt < 5; attempt++) {
        await takeBack();
        if (writing === 'markdown') notes.value = converter!.toMarkdown(area.value);
        const source = await live.flush();
        if (!passed) return source || null;
      }
      return null;
    },
  };
}
