import { t } from '@/core/i18n';
import type { Note } from '@/core/notes';
import { formatDate } from '@/core/posts';
import type { User } from '@/core/users';

/** Remarks in the form that the side panel of the editor draws. */
export const noteItems = (notes: Note[], user: User) => notes.map((note) => ({
  id: note.id, parent_id: note.parent_id, author: note.author || t('Usunięte konto'), content: note.content, date: formatDate(note.created_at, { dateStyle: 'medium', timeStyle: 'short' }), resolved: !!note.resolved_at, mine: note.user_id === user.id, quote: note.quote ?? '',
}));
