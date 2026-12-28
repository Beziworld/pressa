import { applyFilters } from './hooks.ts';
import { t } from './i18n.ts';
import { option } from './options.ts';
import { meta, type Post } from './posts.ts';
import { escapeHtml } from './util.ts';

/** Field of an entry that says what part artificial intelligence had in it. */
export const AI_USED = 'ai_used';
export type AiUsed = 'helped' | 'made';
export const readUsed = (value: unknown): AiUsed | '' => (value === 'helped' || value === 'made' ? value : '');
/** The same information for search engines, in the words of IPTC and schema.org. */
export const sourceType = (value: unknown): string | undefined =>
  ({
    made: 'https://schema.org/TrainedAlgorithmicMediaDigitalSource',
    helped: 'https://schema.org/CompositeWithTrainedAlgorithmicMediaDigitalSource',
    '': undefined,
  })[readUsed(value)];

/** A line under the text of an entry for its readers. */
export async function usedNote(post: Post): Promise<string> {
  if (!option('ai_label')) return '';
  const used = readUsed((await meta(post.id))[AI_USED]);
  if (!used) return '';
  const words =
    used === 'made' ? t('Ten tekst przygotowała sztuczna inteligencja.') : t('Ten tekst powstał z pomocą sztucznej inteligencji.');
  return applyFilters('ai.note', `<p class="ai-note"><small>${escapeHtml(words)}</small></p>`, post);
}
