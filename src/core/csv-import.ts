import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { memory, readRow, sameEntry, targetsOf, writeRow, type Plan, type Target } from './bring-rows.ts';
import { csvLine, decodeText, delimiterOf, parseCsv } from './csv.ts';
import { all } from './db.ts';
import { t } from './i18n.ts';
import { dataDir } from './db.ts';
import { findMedia, mediaUrl } from './media.ts';
import { meta, permalink, postTerms, trashPost, type Post } from './posts.ts';
import { addJob, handleJob, JobStop, MORE } from './queue.ts';
import { siteUrl } from './render.ts';
import { fieldText } from './show-field.ts';
import { valueAt } from './type-fields.ts';
import { findUser } from './users.ts';

/** Import and export of entries as CSV sheets. A sheet from the export can be changed and brought back. */
const folder = (): string => dataDir('imports');
const fileOf = (token: string): string => {
  if (!/^[0-9a-f-]{36}$/.test(token)) throw new Error('Wgrany plik wygasł. Wybierz go ponownie.');
  return path.join(folder(), `${token}.csv`);
};
const KEEP = 7 * 864e5;
export function keepSheet(bytes: Buffer): string {
  for (const name of readdirSync(folder()))
    if (statSync(path.join(folder(), name)).mtimeMs < Date.now() - KEEP) rmSync(path.join(folder(), name), { force: true });
  const text = decodeText(bytes);
  if (text.includes('\u0000')) throw new Error('To nie jest plik CSV. W arkuszu wybierz zapis jako CSV.');
  const rows = parseCsv(text);
  if (rows.length < 2) throw new Error('Plik nie ma wierszy z danymi. Pierwszy wiersz to nazwy kolumn.');
  const token = randomUUID();
  writeFileSync(fileOf(token), text, { mode: 0o600 });
  return token;
}
export interface Sheet {
  columns: string[];
  rows: Record<string, string>[];
}
export function openSheet(token: string): Sheet {
  const file = fileOf(token);
  if (!existsSync(file)) throw new Error('Wgrany plik wygasł. Wybierz go ponownie.');
  const text = readFileSync(file, 'utf8');
  const [head, ...body] = parseCsv(text, delimiterOf(text));
  // Columns without a name, or with a name already used, are still told apart.
  const seen = new Map<string, number>();
  const columns = head.map((name, index) => {
    const base = name.trim() || `${t('Kolumna')} ${index + 1}`;
    const times = (seen.get(base) ?? 0) + 1;
    seen.set(base, times);
    return times > 1 ? `${base} (${times})` : base;
  });
  return { columns, rows: body.map((row) => Object.fromEntries(columns.map((name, index) => [name, row[index] ?? '']))) };
}
export interface Check {
  rows: { line: number; title: string; what: 'new' | 'change' | 'skip' | 'wrong'; note: string }[];
  wrong: number;
  seen: number;
}
/** Reads the first rows as the import would and says what would happen. Nothing changes. */
export async function tryRows({ rows }: Sheet, plan: Plan, most = 200): Promise<Check> {
  const mind = memory();
  const result: Check = { rows: [], wrong: 0, seen: Math.min(rows.length, most) };
  for (const [index, row] of rows.slice(0, most).entries()) {
    try {
      const { input, key } = await readRow(row, plan, mind, true);
      const id = await sameEntry(plan, key);
      if (!id && plan.mode !== 'old' && !input.title?.trim()) throw new Error(t('Brakuje tytułu.'));
      result.rows.push({
        line: index + 2,
        title: input.title ?? key,
        what: id ? (plan.mode === 'new' ? 'skip' : 'change') : plan.mode === 'old' ? 'skip' : 'new',
        note: '',
      });
    } catch (error) {
      result.wrong++;
      result.rows.push({
        line: index + 2,
        title: plan.map.title ? (row[plan.map.title] ?? '') : '',
        what: 'wrong',
        note: (error as Error).message,
      });
    }
  }
  return result;
}
export const startImport = (token: string, plan: Plan, label: string): Promise<number> => {
  openSheet(token);
  return addJob('csv-import', label, { token, plan }, { user: plan.userId });
};
export const MARK = '_import';
export interface Report {
  made: number;
  changed: number;
  left: number;
  wrong: { line: number; note: string }[];
  wrongs: number;
}

export function watchImports(): void {
  handleJob('csv-import', async ({ id, data, state, until, report }) => {
    const { token, plan } = data as { token: string; plan: Plan };
    let sheet: Sheet;
    try {
      sheet = openSheet(token);
    } catch (error) {
      throw new JobStop((error as Error).message);
    }
    const counts: Report = (state.report ??= { made: 0, changed: 0, left: 0, wrong: [], wrongs: 0 });
    let row = Number(state.row) || 0;
    // A part that did not end well leaves entries behind; they say which row was the last one.
    for (const item of await all('SELECT value FROM {post_meta} WHERE name = ? AND value LIKE ?', MARK, `{"job":${id},%`)) {
      const done = Number(/"row":(\d+)/.exec(String(item.value))?.[1]);
      if (done >= row) {
        row = done + 1;
        counts.made++;
      }
    }
    const mind = memory();
    let told = 0;
    for (; row < sheet.rows.length; row++) {
      if (Date.now() > until) {
        state.row = row;
        return MORE;
      }
      try {
        const { state: how } = await writeRow(sheet.rows[row], plan, mind, { mark: { [MARK]: { job: id, row } } });
        counts[how]++;
      } catch (error) {
        if ('code' in (error as object)) throw error;
        counts.wrongs++;
        if (counts.wrong.length < 200) counts.wrong.push({ line: row + 2, note: (error as Error).message.slice(0, 300) });
      }
      state.row = row + 1;
      if (Date.now() - told > 1000) {
        told = Date.now();
        await report(row + 1, sheet.rows.length);
      }
    }
    await report(sheet.rows.length, sheet.rows.length);
    return t('Dodane: {made}, zmienione: {changed}, pominięte: {left}, z błędem: {wrong}.', {
      made: counts.made,
      changed: counts.changed,
      left: counts.left,
      wrong: counts.wrongs,
    });
  });
  handleJob('csv-undo', async ({ data, state, until, report }) => {
    const list = await all(
      'SELECT m.post_id FROM {post_meta} m JOIN {posts} p ON p.id = m.post_id WHERE m.name = ? AND m.value LIKE ? AND p.version = 1 AND p.status != ? ORDER BY m.post_id',
      MARK,
      `{"job":${Number(data.job)},%`,
      'trash',
    );
    let done = Number(state.done) || 0;
    const total = done + list.length;
    for (const { post_id } of list) {
      if (Date.now() > until) {
        state.done = done;
        return MORE;
      }
      await trashPost(post_id);
      done++;
      if (done % 50 === 0) await report(done, total);
    }
    return t('W koszu: {count}. Treści zmienione później zostały.', { count: done });
  });
}
export const undoImport = (job: number, user: number): Promise<number> => addJob('csv-undo', t('Cofanie importu'), { job }, { user });
export async function reportOf(job: number): Promise<{ plan: Plan; report: Report } | null> {
  const row = (await all("SELECT data, state FROM {jobs} WHERE id = ? AND kind = 'csv-import'", job))[0];
  try {
    return row
      ? { plan: JSON.parse(row.data).plan, report: { made: 0, changed: 0, left: 0, wrong: [], wrongs: 0, ...JSON.parse(row.state).report } }
      : null;
  } catch {
    return null;
  }
}

async function cellOf(post: Post, values: Record<string, unknown>, target: Target): Promise<string> {
  if (target.field) {
    const value = valueAt(
      values,
      target.path!.replace(/\.(lat|lng|label)$/, (end) => (target.field!.type === 'place' ? '' : end)),
    );
    if (target.field.type === 'place') {
      const part = /\.(lat|lng|label)$/.exec(target.path!)?.[1];
      return part ? String((value as Record<string, unknown>)?.[part] ?? '') : '';
    }
    return ['image', 'file', 'gallery'].includes(target.field.type)
      ? (await fieldText(target.field, value, true))
          .split('|')
          .filter(Boolean)
          .map((item) => siteUrl(item))
          .join('|')
      : fieldText(target.field, value, true);
  }
  if (target.key.startsWith('term:')) return (await postTerms(post.id, target.key.slice(5))).map((term) => term.name).join('|');
  if (target.key === 'author') return (await findUser(post.author_id))?.login ?? '';
  if (target.key === 'image') {
    const media = await findMedia(post.featured_id);
    return media ? siteUrl(mediaUrl(media)) : '';
  }
  if (target.key === 'parent') return String(post.parent_id ?? '');
  return String((post as unknown as Record<string, unknown>)[target.key] ?? '');
}
/** All entries of a type as a sheet, sent while it is being made. */
export function exportSheet(type: string, own: number | null): ReadableStream<Uint8Array> {
  let last = 0;
  let targets: Target[] = [];
  const encoder = new TextEncoder();
  return new ReadableStream({
    async start(controller) {
      targets = (await targetsOf(type)).filter((target) => !(target.field?.type === 'place' && !/\.(lat|lng|label)$/.test(target.path!)));
      controller.enqueue(encoder.encode(`\ufeff${csvLine([...targets.map((target) => target.key.replace(/^field:/, '')), 'link'])}`));
    },
    async pull(controller) {
      const posts = await all<Post>(
        `SELECT * FROM {posts} WHERE type = ? AND status != 'trash' AND id > ? ${own ? 'AND author_id = ?' : ''} ORDER BY id LIMIT 100`,
        type,
        last,
        ...(own ? [own] : []),
      );
      if (!posts.length) return controller.close();
      let text = '';
      for (const post of posts) {
        last = post.id;
        const values = await meta(post.id);
        text += csvLine([...(await Promise.all(targets.map((target) => cellOf(post, values, target)))), siteUrl(await permalink(post))]);
      }
      controller.enqueue(encoder.encode(text));
    },
  });
}
