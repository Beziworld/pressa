import type { Editor } from '@tiptap/core';
import { mergeAttributes } from '@tiptap/core';
import { Table } from '@tiptap/extension-table';
import type { Node as Block } from '@tiptap/pm/model';
import { cellAround, CellSelection, TableMap } from '@tiptap/pm/tables';

/** Widths of columns in percent. They are kept as classes, because addresses and styles typed into a text are removed. */
export const WIDTHS = ['10', '15', '20', '25', '30', '40', '50', '60', '70', '80'];
const widthsOf = (value: unknown): string[] =>
  String(value ?? '')
    .split(',')
    .map((one) => (WIDTHS.includes(one) ? one : ''));
/** Text of the attribute for a list of widths; nothing when no column has one. */
const written = (list: string[]): string | null => (list.some(Boolean) ? list.join(',') : null);
export const widthAt = (value: unknown, column: number): string => widthsOf(value)[column] ?? '';
/** The widths after one of them has changed. */
export function withWidth(value: unknown, count: number, column: number, width: string): string | null {
  const now = widthsOf(value);
  return written(
    Array.from({ length: count }, (_, index) => (index === column ? (WIDTHS.includes(width) ? width : '') : (now[index] ?? ''))),
  );
}
/** The widths after a column has come or gone, so the others keep theirs. */
export function shiftWidths(value: unknown, column: number, change: 1 | -1): string | null {
  const now = widthsOf(value);
  if (!now.some(Boolean)) return null;
  while (now.length < column) now.push('');
  if (change > 0) now.splice(column, 0, '');
  else now.splice(column, 1);
  return written(now);
}
export const columnsOf = (table: Block): number => TableMap.get(table).width;

/** A table with a caption and widths of columns. */
export const PressaTable = Table.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      caption: {
        default: '',
        parseHTML: (element: HTMLElement) => element.querySelector(':scope > caption')?.textContent?.trim() ?? '',
        renderHTML: () => ({}),
      },
      widths: {
        default: null,
        parseHTML: (element: HTMLElement) =>
          written(
            [...element.querySelectorAll(':scope > colgroup > col')]
              .map((column) => /(?:^|\s)col-(\d+)(?:\s|$)/.exec(column.className)?.[1] ?? '')
              .map((one) => (WIDTHS.includes(one) ? one : '')),
          ),
        renderHTML: () => ({}),
      },
    };
  },
  // A caption is an attribute, so its words may not be read a second time as a cell.
  parseHTML: () => [{ tag: 'table' }, { tag: 'caption', ignore: true }],
  renderHTML({ node, HTMLAttributes }) {
    const count = columnsOf(node);
    const widths = widthsOf(node.attrs.widths);
    return [
      'table',
      mergeAttributes(this.options.HTMLAttributes, HTMLAttributes, { style: `min-width: ${count * this.options.cellMinWidth}px` }),
      ...(node.attrs.caption ? [['caption', {}, String(node.attrs.caption)]] : []),
      ['colgroup', {}, ...Array.from({ length: count }, (_, index) => ['col', widths[index] ? { class: `col-${widths[index]}` } : {}])],
      ['tbody', 0],
    ] as any;
  },
  addNodeView: () => null,
});

/** The table around the caret and the column the caret stands in. */
function spot(editor: Editor): { table: Block; pos: number; column: number } | null {
  const { selection } = editor.state;
  const cell = selection instanceof CellSelection ? selection.$headCell : cellAround(selection.$from);
  if (!cell) return null;
  const table = cell.node(-1);
  const start = cell.start(-1);
  return { table, pos: start - 1, column: TableMap.get(table).colCount(cell.pos - start) };
}
/** The column of the caret, counted from the left; -1 outside of a table. */
export const columnAt = (editor: Editor): number => spot(editor)?.column ?? -1;
/** Adds or removes a column and moves the widths of the others along. */
export function changeColumn(editor: Editor, what: 'before' | 'after' | 'delete'): void {
  const found = spot(editor);
  const { selection } = editor.state;
  const several = selection instanceof CellSelection && selection.$anchorCell.pos !== selection.$headCell.pos;
  const run = { before: 'addColumnBefore', after: 'addColumnAfter', delete: 'deleteColumn' } as const;
  editor.chain().focus()[run[what]]().run();
  if (!found?.table.attrs.widths) return;
  const now = editor.state.doc.nodeAt(found.pos);
  if (now?.type.name !== 'table') return;
  // Several columns may have gone at once; their widths are then given up instead of being guessed.
  const widths =
    several && what === 'delete'
      ? null
      : shiftWidths(found.table.attrs.widths, found.column + (what === 'after' ? 1 : 0), what === 'delete' ? -1 : 1);
  editor.view.dispatch(editor.state.tr.setNodeAttribute(found.pos, 'widths', widths));
}
/** Chooses the cell of the caret with its neighbour, and then further ones, so cells can be joined without a mouse. */
export function growCells(editor: Editor, axis: 'right' | 'down'): void {
  const { state } = editor;
  const { selection } = state;
  const $anchor = selection instanceof CellSelection ? selection.$anchorCell : cellAround(selection.$from);
  if (!$anchor) return;
  const table = $anchor.node(-1);
  const start = $anchor.start(-1);
  const map = TableMap.get(table);
  const $head = selection instanceof CellSelection ? selection.$headCell : $anchor;
  const box = map.rectBetween($anchor.pos - start, $head.pos - start);
  const fits = axis === 'right' ? box.right < map.width : box.bottom < map.height;
  const [row, column] = [box.bottom - 1 + (fits && axis === 'down' ? 1 : 0), box.right - 1 + (fits && axis === 'right' ? 1 : 0)];
  const first = map.map[box.top * map.width + box.left];
  const last = map.map[row * map.width + column];
  editor.view.dispatch(state.tr.setSelection(CellSelection.create(state.doc, start + first, start + last) as any));
  editor.view.focus();
}
