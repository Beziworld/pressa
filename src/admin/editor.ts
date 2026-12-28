import { t } from './t';
import { Editor } from '@tiptap/core';
import Image from '@tiptap/extension-image';
import { TableKit } from '@tiptap/extension-table';
import StarterKit from '@tiptap/starter-kit';

interface Tools {
  pickMedia: () => Promise<{ url?: string; label: string }[]>;
  touch: () => void;
}
type Command = { label: string; title: string; run: (editor: Editor) => void; active?: (editor: Editor) => boolean };

const heading = (level: 2 | 3 | 4): Command => ({
  label: `H${level}`,
  title: t('Nagłówek {level}', { level }),
  run: (editor) => editor.chain().focus().toggleHeading({ level }).run(),
  active: (editor) => editor.isActive('heading', { level }),
});

/** Replaces a textarea with a visual editor; the textarea keeps the HTML that is submitted. */
export function mount(area: HTMLTextAreaElement, { pickMedia, touch }: Tools): void {
  const box = document.createElement('div');
  box.className = 'editor';
  const bar = Object.assign(document.createElement('div'), { className: 'editor-bar' });
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', t('Formatowanie'));
  const body = document.createElement('div');
  box.append(bar, body);
  area.before(box);
  area.hidden = true;

  const editor = new Editor({
    element: body,
    extensions: [
      StarterKit.configure({ link: { openOnClick: false, autolink: true } }),
      Image,
      TableKit.configure({ table: { resizable: false } }),
    ],
    content: area.value,
    editorProps: {
      attributes: { 'aria-label': document.querySelector(`label[for="${area.id}"]`)?.textContent ?? t('Treść'), class: 'editor-body' },
    },
    onUpdate: () => {
      area.value = editor.isEmpty ? '' : editor.getHTML();
      touch();
    },
  });

  area.addEventListener('pressa:load', () => editor.commands.setContent(area.value, { emitUpdate: false }));
  const commands: Command[] = [
    heading(2),
    heading(3),
    heading(4),
    { label: 'B', title: t('Pogrubienie'), run: (e) => e.chain().focus().toggleBold().run(), active: (e) => e.isActive('bold') },
    { label: 'I', title: t('Kursywa'), run: (e) => e.chain().focus().toggleItalic().run(), active: (e) => e.isActive('italic') },
    { label: 'U', title: t('Podkreślenie'), run: (e) => e.chain().focus().toggleUnderline().run(), active: (e) => e.isActive('underline') },
    { label: t('Odnośnik'), title: t('Wstaw lub usuń odnośnik'), run: setLink, active: (e) => e.isActive('link') },
    {
      label: t('Lista'),
      title: t('Lista punktowana'),
      run: (e) => e.chain().focus().toggleBulletList().run(),
      active: (e) => e.isActive('bulletList'),
    },
    {
      label: '1. 2.',
      title: t('Lista numerowana'),
      run: (e) => e.chain().focus().toggleOrderedList().run(),
      active: (e) => e.isActive('orderedList'),
    },
    {
      label: t('Cytat'),
      title: t('Cytat'),
      run: (e) => e.chain().focus().toggleBlockquote().run(),
      active: (e) => e.isActive('blockquote'),
    },
    {
      label: t('Kod'),
      title: t('Blok kodu'),
      run: (e) => e.chain().focus().toggleCodeBlock().run(),
      active: (e) => e.isActive('codeBlock'),
    },
    {
      label: t('Obraz'),
      title: t('Wstaw obraz z biblioteki'),
      run: async (e) => {
        for (const item of await pickMedia()) if (item.url) e.chain().focus().setImage({ src: item.url, alt: item.label }).run();
      },
    },
    {
      label: t('Tabela'),
      title: t('Wstaw tabelę'),
      run: (e) => e.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(),
      active: (e) => e.isActive('table'),
    },
    { label: t('Linia'), title: t('Linia pozioma'), run: (e) => e.chain().focus().setHorizontalRule().run() },
    { label: t('Cofnij'), title: t('Cofnij'), run: (e) => e.chain().focus().undo().run() },
    { label: t('Ponów'), title: t('Ponów'), run: (e) => e.chain().focus().redo().run() },
  ];
  const linkForm = Object.assign(document.createElement('div'), { className: 'editor-link', hidden: true });
  const address = Object.assign(document.createElement('input'), { type: 'text', placeholder: 'https://, /strona/ albo #kotwica' });
  address.setAttribute('aria-label', t('Adres odnośnika'));
  const apply = Object.assign(document.createElement('button'), { type: 'button', textContent: t('Zapisz odnośnik') });
  const saveLink = (): void => {
    linkForm.hidden = true;
    const chain = editor.chain().focus().extendMarkRange('link');
    if (address.value.trim()) chain.setLink({ href: address.value.trim() }).run();
    else chain.unsetLink().run();
  };
  apply.onclick = saveLink;
  address.onkeydown = (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      saveLink();
    }
    if (event.key === 'Escape') linkForm.hidden = true;
  };
  linkForm.append(address, apply);
  bar.after(linkForm);
  function setLink(): void {
    linkForm.hidden = !linkForm.hidden;
    address.value = editor.getAttributes('link').href ?? '';
    if (!linkForm.hidden) address.focus();
  }

  const buttons = commands.map((command) => {
    const button = Object.assign(document.createElement('button'), { type: 'button', textContent: command.label, title: command.title });
    button.setAttribute('aria-label', command.title);
    button.onclick = () => command.run(editor);
    bar.append(button);
    return { button, command };
  });
  const source = Object.assign(document.createElement('button'), { type: 'button', textContent: 'HTML', title: t('Pokaż źródło HTML') });
  source.onclick = () => {
    area.hidden = !area.hidden;
    body.hidden = !area.hidden;
    if (area.hidden) editor.commands.setContent(area.value);
    source.setAttribute('aria-pressed', String(!area.hidden));
  };
  bar.append(source);
  const refresh = (): void =>
    buttons.forEach(({ button, command }) => command.active && button.setAttribute('aria-pressed', String(command.active(editor))));
  editor.on('transaction', refresh);
  refresh();
}
