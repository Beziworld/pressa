import { all, count, now } from './db.ts';
import { option, setOption } from './options.ts';
import type { Post } from './posts.ts';
import { checkAccess } from './seo/access.ts';
import type { Check } from './seo/analysis.ts';
import { contentTypes } from './types.ts';

/** Obstacles found in published entries, for the whole site at once. */
export interface AccessRow {
  id: number;
  type: string;
  title: string;
  checks: Check[];
}
export interface AccessReport {
  at: string;
  pages: number;
  found: number;
  counts: Record<string, number>;
  rows: AccessRow[];
}
const NAME = 'a11y_report';
const KEPT = 300;
const types = (): string[] =>
  contentTypes()
    .filter((type) => type.supports.includes('editor'))
    .map((type) => type.name);
export const accessReport = (): AccessReport | null => option<AccessReport | null>(NAME, null);
/** Looks through a part of the site. Returns whether it has reached the end. */
export async function scanAccess(
  state: Record<string, any>,
  until: number,
  report: (done: number, total: number) => Promise<void>,
): Promise<boolean> {
  const names = types();
  const where = `type IN (${names.map(() => '?').join(', ')}) AND status = 'publish'`;
  state.total ??= await count(`SELECT COUNT(*) FROM {posts} WHERE ${where}`, ...names);
  state.last ??= 0;
  state.pages ??= 0;
  state.found ??= 0;
  state.counts ??= {};
  state.rows ??= [];
  for (;;) {
    const posts = await all<Post>(`SELECT * FROM {posts} WHERE ${where} AND id > ? ORDER BY id LIMIT 50`, ...names, state.last);
    for (const post of posts) {
      const checks = checkAccess(post.content).filter((check) => check.grade !== 'good');
      state.pages++;
      state.last = post.id;
      if (!checks.length) continue;
      state.found++;
      for (const check of checks) state.counts[check.id] = (state.counts[check.id] ?? 0) + Number(check.values?.count ?? 1);
      if (state.rows.length < KEPT) state.rows.push({ id: post.id, type: post.type, title: post.title, checks });
    }
    if (posts.length < 50) break;
    await report(state.pages, state.total);
    if (Date.now() > until) return false;
  }
  await setOption(NAME, {
    at: now(),
    pages: state.pages,
    found: state.found,
    counts: state.counts,
    rows: state.rows,
  } satisfies AccessReport);
  return true;
}
