import sharp from 'sharp';
import { t } from './i18n.ts';

/** How much of a file a program has made. Empty for one made by people. */
export const AI_MARKS = ['made', 'changed'] as const;
export type AiMark = (typeof AI_MARKS)[number];
export const aiMark = (value: unknown): AiMark | null => (AI_MARKS.includes(value as AiMark) ? (value as AiMark) : null);
export const aiChoices = (): Record<string, string> => ({
  '': t('Bez udziału AI'),
  made: t('Utworzony przez AI'),
  changed: t('Zmieniony z użyciem AI'),
});
/** Words shown next to a file on the site. */
export function aiNote(mark: AiMark, mime: string): string {
  const kind = mime.split('/')[0];
  if (kind === 'video') return mark === 'made' ? t('Film utworzony przez AI') : t('Film zmieniony z użyciem AI');
  if (kind === 'audio') return mark === 'made' ? t('Nagranie utworzone przez AI') : t('Nagranie zmienione z użyciem AI');
  return mark === 'made' ? t('Obraz utworzony przez AI') : t('Obraz zmieniony z użyciem AI');
}
/**
 * What a file says of itself. Programs write the kind of its source from the list of IPTC into the
 * notes of the file or into its signed history (C2PA).
 */
export async function markInside(bytes: Buffer, mime: string): Promise<AiMark | null> {
  // The notes of a picture may lie in it compressed.
  const notes =
    mime.startsWith('image/') && mime !== 'image/svg+xml'
      ? (
          await sharp(bytes)
            .metadata()
            .catch(() => null)
        )?.xmp
      : null;
  return read(bytes) ?? (notes ? read(notes) : null);
}
function read(bytes: Buffer): AiMark | null {
  if (bytes.includes('compositeWithTrainedAlgorithmicMedia') || bytes.includes('compositeSynthetic')) return 'changed';
  return bytes.includes('trainedAlgorithmicMedia') ? 'made' : null;
}
