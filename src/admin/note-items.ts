import { t } from '@/core/i18n';
import type { marksOf, Note } from '@/core/notes';
import { formatDate } from '@/core/posts';
import type { User } from '@/core/users';

/** Remarks in the form that the side panel of the editor draws. */
export const noteItems = (notes: Note[], user: User, marks: Awaited<ReturnType<typeof marksOf>> = []) =>
  notes.map((note) => ({
    id: note.id,
    parent_id: note.parent_id,
    author: note.author ? (note.guest ? t('{name} (gość)', { name: note.author }) : note.author) : t('Usunięte konto'),
    content: note.content,
    date: formatDate(note.created_at, { dateStyle: 'medium', timeStyle: 'short' }),
    resolved: !!note.resolved_at,
    mine: note.user_id === user.id,
    quote: note.quote ?? '',
    assigned: note.assigned_to,
    assignee: note.assignee,
    suggestion: note.suggestion ?? '',
    marks: Object.entries(
      Object.groupBy(
        marks.filter((mark) => mark.note_id === note.id),
        (mark) => mark.mark,
      ),
    ).map(([mark, list]) => ({
      mark,
      count: list!.length,
      names: list!.map((item) => item.name).join(', '),
      mine: list!.some((item) => item.user_id === user.id),
    })),
  }));
