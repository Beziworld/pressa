import { readFileSync } from 'node:fs';
import path from 'node:path';
import { guessMap, memory, targetsOf, writeRow, type Plan } from '@/core/bring-rows';
import { all, dataDir } from '@/core/db';
import { storeFile } from '@/core/media';
import { savePost, type Post, type Status } from '@/core/posts';
import { contentTypes } from '@/core/types';

/** What a form that creates entries needs to know. */
export interface Making {
  entry_type?: string;
  entry_status?: string;
  entry_map?: { field: string; target: string }[];
  entry_tell?: boolean;
}
export interface Given {
  label: string;
  value: string;
  file?: string;
  signature?: boolean;
  consent?: string;
}
export const SENDER = '_form_sender';
const PICTURE = /\.(jpe?g|png|webp|gif|avif)$/i;

/**
 * Makes an entry out of a sent form. Answers go to places of the same name, and the owner may
 * point others. Whatever the form says, the entry waits for a person unless the owner has
 * decided otherwise, and it can never replace one that is already there.
 */
export async function makeEntry(making: Making, values: Given[], sender: string | undefined, form: string): Promise<Post | null> {
  const type = contentTypes().find((item) => item.name === making.entry_type);
  if (!type) return null;
  const targets = await targetsOf(type.name);
  const answers = values.filter((item) => !item.consent && !item.signature);
  const own = new Map((making.entry_map ?? []).map((item) => [item.field.trim().toLowerCase(), item.target.trim()]));
  const map: Record<string, string> = {};
  for (const { label } of answers) {
    const wanted = own.get(label.toLowerCase());
    const target =
      wanted &&
      targets.find(
        (item) =>
          item.key === wanted || item.path === wanted || item.key === `term:${wanted}` || item.label.toLowerCase() === wanted.toLowerCase(),
      );
    if (target) map[target.key] = label;
  }
  const free = answers.map((item) => item.label).filter((label) => !own.has(label.toLowerCase()));
  for (const [key, label] of Object.entries(guessMap(free, targets))) map[key] ??= label;
  // These would let a stranger decide who the author is and whether the entry is public.
  for (const key of ['id', 'status', 'author', 'slug', 'published_at', 'parent', 'position', 'language']) delete map[key];
  const row: Record<string, string> = {};
  for (const { label, value, file } of answers) {
    row[label] = value;
    if (!file) continue;
    // Pictures go to the library, because the entry has to show them; other files stay with the message.
    const used = Object.entries(map).some(
      ([key, from]) =>
        from === label &&
        (key === 'image' || ['image', 'gallery', 'file'].includes(targets.find((target) => target.key === key)?.field?.type ?? '')),
    );
    row[label] =
      used && PICTURE.test(value)
        ? String((await storeFile(value, readFileSync(path.join(dataDir('uploads', 'private', 'forms'), path.basename(file))), null)).id)
        : '';
  }
  if (!map.title) {
    map.title = '\u0000title';
    row['\u0000title'] = answers.find((item) => item.value && !item.file)?.value.slice(0, 120) || form;
  }
  if (!row[map.title]) row[map.title] = form;
  const status = (['draft', 'pending', 'publish'].includes(making.entry_status ?? '') ? making.entry_status : 'pending') as Status;
  const plan: Plan = { type: type.name, map, key: '', mode: 'new', status, userId: null, words: true };
  return (await writeRow(row, plan, memory(), { mark: { _form: form, ...(making.entry_tell && sender ? { [SENDER]: sender } : {}) } }))
    .post;
}
/** Takes the address of a person off the entries that came from a form. */
export async function forgetSender(email: string): Promise<number> {
  const rows = await all('SELECT post_id FROM {post_meta} WHERE name = ? AND value = ?', SENDER, JSON.stringify(email));
  for (const row of rows) await savePost({ meta: { [SENDER]: '' } }, row.post_id);
  return rows.length;
}
