import { all } from '../db.ts';
import { permalink, type Post } from '../posts.ts';
import { suggestLinks } from './links.ts';

/** A drawing of links between texts: what leads where, which texts stand alone and what to join. */
export interface Dot {
  id: number;
  type: string;
  title: string;
  key: boolean;
  in: number;
  out: number;
  x: number;
  y: number;
  r: number;
}
export interface Plan {
  dots: Dot[];
  lines: { from: number; to: number }[];
  /** Entries that did not fit on the drawing. */ more: number;
}
const MOST = 150;
export const SIZE = [1000, 640] as const;

/** Places dots so that joined ones are close. It starts from a circle, so the same site always looks the same. */
export function spread(count: number, lines: [number, number][], [width, height]: readonly [number, number] = SIZE): [number, number][] {
  const spots = Array.from({ length: count }, (_, index): [number, number] => {
    const angle = index * 2.399963;
    const far = Math.sqrt((index + 0.5) / count) * 0.45;
    return [width / 2 + Math.cos(angle) * far * width, height / 2 + Math.sin(angle) * far * height];
  });
  const ideal = Math.min(120, Math.sqrt((width * height) / Math.max(1, count)) * 0.75);
  for (let turn = 0; turn < 220; turn++) {
    const heat = (1 - turn / 220) * ideal * 0.6;
    const moves = spots.map((): [number, number] => [0, 0]);
    for (let a = 0; a < count; a++)
      for (let b = a + 1; b < count; b++) {
        const [dx, dy] = [spots[a][0] - spots[b][0], spots[a][1] - spots[b][1]];
        const far = Math.max(1, Math.hypot(dx, dy));
        if (far > ideal * 2.5) continue;
        const push = (ideal * ideal) / far / far;
        moves[a][0] += dx * push;
        moves[a][1] += dy * push;
        moves[b][0] -= dx * push;
        moves[b][1] -= dy * push;
      }
    for (const [a, b] of lines) {
      const [dx, dy] = [spots[a][0] - spots[b][0], spots[a][1] - spots[b][1]];
      const pull = Math.hypot(dx, dy) / ideal / 2;
      moves[a][0] -= dx * pull;
      moves[a][1] -= dy * pull;
      moves[b][0] += dx * pull;
      moves[b][1] += dy * pull;
    }
    spots.forEach((spot, index) => {
      const [dx, dy] = [moves[index][0] + (width / 2 - spot[0]) * 0.02, moves[index][1] + (height / 2 - spot[1]) * 0.03];
      const far = Math.max(0.01, Math.hypot(dx, dy));
      spot[0] = Math.min(width - 24, Math.max(24, spot[0] + (dx / far) * Math.min(far, heat)));
      spot[1] = Math.min(height - 24, Math.max(36, spot[1] + (dy / far) * Math.min(far, heat)));
    });
  }
  return spots;
}
export async function linkPlan(term?: number): Promise<Plan> {
  const inside = term ? 'AND p.id IN (SELECT post_id FROM {term_links} WHERE term_id = ?)' : '';
  const posts = await all(
    `SELECT p.id, p.type, p.title, c.value AS corner FROM {posts} p LEFT JOIN {post_meta} c ON c.post_id = p.id AND c.name = 'seo_cornerstone' WHERE p.status = 'publish' ${inside} ORDER BY p.published_at DESC LIMIT 20000`,
    ...(term ? [term] : []),
  );
  const ids = new Set(posts.map((post) => post.id as number));
  const links = (await all("SELECT DISTINCT l.post_id, l.target_id FROM {links} l WHERE l.target_id IS NOT NULL AND l.state = ''"))
    .map((row) => ({ from: row.post_id as number, to: row.target_id as number }))
    .filter((link) => ids.has(link.from) && ids.has(link.to) && link.from !== link.to);
  const [ins, outs] = [new Map<number, number>(), new Map<number, number>()];
  for (const { from, to } of links) {
    ins.set(to, (ins.get(to) ?? 0) + 1);
    outs.set(from, (outs.get(from) ?? 0) + 1);
  }
  const weight = (post: any): number => (post.corner === 'true' ? 1000 : 0) + (ins.get(post.id) ?? 0) * 3 + (outs.get(post.id) ?? 0);
  const chosen = [...posts].sort((a, b) => weight(b) - weight(a)).slice(0, MOST);
  const index = new Map(chosen.map((post, at) => [post.id as number, at]));
  const lines = links.filter((link) => index.has(link.from) && index.has(link.to));
  const spots = spread(
    chosen.length,
    lines.map((link) => [index.get(link.from)!, index.get(link.to)!]),
  );
  return {
    dots: chosen.map((post, at) => ({
      id: post.id,
      type: post.type,
      title: post.title,
      key: post.corner === 'true',
      in: ins.get(post.id) ?? 0,
      out: outs.get(post.id) ?? 0,
      x: Math.round(spots[at][0]),
      y: Math.round(spots[at][1]),
      r: Math.min(18, 5 + Math.sqrt(ins.get(post.id) ?? 0) * 3),
    })),
    lines,
    more: posts.length - chosen.length,
  };
}
export interface Joining {
  to: { id: number; type: string; title: string; url: string };
  from: { id: number; type: string; title: string }[];
}
/** For texts nothing leads to: which others talk about the same, so a link would stand there naturally. */
export async function joinings(lonely: Post[], limit = 10): Promise<Joining[]> {
  const found = new Map<number, Joining['from']>();
  const wanted = new Map(lonely.map((post) => [post.id, post]));
  // Each text is asked what it could link to, and only answers that lead to a lonely one are kept.
  for (const post of await all<Post>("SELECT * FROM {posts} WHERE status = 'publish' ORDER BY published_at DESC LIMIT 80")) {
    if (!post.content) continue;
    for (const one of await suggestLinks(post, post.content, 12))
      if (wanted.has(one.id) && (found.get(one.id)?.length ?? 0) < 3)
        found.set(one.id, [...(found.get(one.id) ?? []), { id: post.id, type: post.type, title: post.title }]);
    if ([...found.values()].filter((list) => list.length > 1).length >= limit) break;
  }
  return Promise.all(
    [...found].slice(0, limit).map(async ([id, from]) => {
      const post = wanted.get(id)!;
      return { to: { id, type: post.type, title: post.title, url: await permalink(post) }, from };
    }),
  );
}
