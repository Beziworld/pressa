import { Extension, type AnyExtension } from '@tiptap/core';
import { TableCell, TableHeader, TableRow } from '@tiptap/extension-table';
import { CharacterCount, Placeholder } from '@tiptap/extensions';
import type { Node as Block } from '@tiptap/pm/model';
import { Plugin } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import StarterKit from '@tiptap/starter-kit';
import type { FormParts } from '../form-share';
import type { Notes } from '../notes';
import { t } from '../t';
import { Flow } from './flow';
import { Highlight, Spoken, Subscript, Superscript } from './marks';
import { Blocks, manyBlocks } from './many';
import { BlockStyles, blockNodes, BLOCKS, Named, Remark, TextColor, type Tools as NodeTools, type Media } from './nodes';
import type { Stock } from './stock';
import { suggestions } from './suggest';
import { PressaTable } from './table';
import { current } from './units';

export interface Tools extends Omit<NodeTools, 'preview' | 'describe'> {
  pickPosts: (kind: string, many?: boolean) => Promise<Media[]>;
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
/** Attributes that are content and not the look of a block. */
const CONTENT = new Set(['src', 'alt', 'href', 'images', 'caption', 'blank', 'rel', 'poster', 'tracks', 'transcript']);
/** The build of a text, without its words, pictures and addresses. Paragraphs, points, rows and questions in a row count as one. */
const shapeOf = (node: Block): string => {
  const inside: string[] = [];
  if (!node.isTextblock)
    node.forEach((child) => {
      const shape = shapeOf(child);
      if (!(['paragraph', 'listItem', 'tableRow', 'details'].includes(child.type.name) && inside.at(-1) === shape)) inside.push(shape);
    });
  // What a place puts into a shared pattern is content, and which pattern it shows is the build.
  const looks = Object.entries(node.attrs)
    .filter(([name]) => !CONTENT.has(name))
    .map(([name, value]) => [name, name === 'data' && node.attrs.block === 'pattern' ? value?.id : value]);
  return `${node.type.name}${JSON.stringify(looks)}[${inside.join('')}]`;
};
/** Everything the editor knows: blocks, marks and the rules of this page. */
export function setUp({ tools, stock, locked, ready }: { tools: Tools; stock: Stock; locked: boolean; ready: () => boolean }) {
  const { preview, describe } = stock;
  /** Keeps the build of a locked page. What others change in the same text passes, because the server has already judged it. */
  const Locked = Extension.create({
    name: 'lockedLayout',
    addProseMirrorPlugins: () => [
      new Plugin({
        filterTransaction: (transaction, state) => {
          if (!transaction.docChanged || transaction.getMeta('y-sync$') || !ready() || shapeOf(state.doc) === shapeOf(transaction.doc))
            return true;
          tools.toast(t('Układ tej strony jest zablokowany. Możesz zmieniać teksty i zdjęcia.'));
          return false;
        },
      }),
    ],
  });
  return (together: boolean): AnyExtension[] => [
    ...(locked ? [Locked] : []),
    Flow,
    StarterKit.configure({
      ...(together ? { undoRedo: false as const } : {}),
      link: { openOnClick: false, autolink: true, HTMLAttributes: { target: null, rel: null } },
      dropcursor: { width: 3, color: 'var(--accent)' },
    }),
    PressaTable.configure({ resizable: false }),
    TableRow,
    TableHeader,
    TableCell,
    CharacterCount,
    BlockStyles,
    TextColor,
    Superscript,
    Subscript,
    Highlight,
    Spoken,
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
}
