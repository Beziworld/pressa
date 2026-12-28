import { createHash } from 'node:crypto';
import { get, now, run } from './db.ts';
import { Refusal } from './service.ts';

/**
 * A request that is sent again after a broken connection must not create a second thing. The
 * program gives each piece of work a name of its own in the header `Idempotency-Key`; the first
 * answer is kept for a day and given again to every repeat.
 */
const NAME = /^[\w.:-]{8,200}$/;
const LIFE = 864e5;
/** After this time a request nobody has finished is taken for lost, for example with its server. */
const LOST = 5 * 6e4;

export async function once(request: Request, owner: string, work: () => Promise<Response>): Promise<Response> {
  const name = request.headers.get('idempotency-key');
  if (name === null) return work();
  if (!NAME.test(name)) throw new Refusal(400, 'Nagłówek Idempotency-Key ma od 8 do 200 liter, cyfr i znaków . : _ -');
  const hash = (...parts: (string | Buffer)[]): string => {
    const sum = createHash('sha256');
    for (const part of parts) sum.update(part).update('\0');
    return sum.digest('base64url');
  };
  const mark = hash(owner, name);
  const content = hash(request.method, new URL(request.url).pathname, Buffer.from(await request.clone().arrayBuffer()));
  const claim = async (): Promise<boolean> => {
    try {
      await run('INSERT INTO {api_repeats} (mark, content, status, answer, created_at) VALUES (?, ?, 0, ?, ?)', mark, content, '', now());
      return true;
    } catch {
      return false;
    }
  };
  await run(
    'DELETE FROM {api_repeats} WHERE mark = ? AND (created_at < ? OR (status = 0 AND created_at < ?))',
    mark,
    new Date(Date.now() - LIFE).toISOString(),
    new Date(Date.now() - LOST).toISOString(),
  );
  if (!(await claim())) {
    const known = await get('SELECT content, status, answer FROM {api_repeats} WHERE mark = ?', mark);
    if (known && known.content !== content) throw new Refusal(422, 'Ten Idempotency-Key należy do innego zapytania.');
    if (!known?.status) throw new Refusal(409, 'To zapytanie jest właśnie wykonywane. Spróbuj ponownie za chwilę.');
    return new Response(known.answer, {
      status: Number(known.status),
      headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Idempotency-Replayed': 'true' },
    });
  }
  try {
    const response = await work();
    const answer = await response.clone().text();
    await run('UPDATE {api_repeats} SET status = ?, answer = ? WHERE mark = ?', response.status, answer, mark);
    return response;
  } catch (error) {
    // Nothing has been made, so the same name may be used for another attempt.
    await run('DELETE FROM {api_repeats} WHERE mark = ?', mark);
    throw error;
  }
}
export const pruneRepeats = async (): Promise<number> =>
  (await run('DELETE FROM {api_repeats} WHERE created_at < ?', new Date(Date.now() - LIFE).toISOString())).changes;
