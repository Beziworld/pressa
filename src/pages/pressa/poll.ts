import type { APIRoute } from 'astro';
import { all } from '@/core/db';
import { decode } from '@/core/blocks';
import { errorResponse } from '@/core/error-page';
import { pollAnswers, pollHtml } from '@/core/more-blocks';
import { pollId, vote } from '@/core/polls';

/** The poll with this mark, looked for in published entries, so nobody can start a poll of their own. */
async function findPoll(id: string): Promise<{ question: string; answers: string[] } | null> {
  if (!/^[\w-]{20}$/.test(id)) return null;
  for (const row of await all(
    "SELECT content FROM {posts} WHERE status IN ('publish', 'private') AND content LIKE '%data-block=\"poll\"%'",
  )) {
    for (const [tag] of String(row.content).matchAll(/<div(?:[^>"]|"[^"]*")*\sdata-block="poll"(?:[^>"]|"[^"]*")*>/g)) {
      try {
        const { question = '', answers = '' } = JSON.parse(decode(/data-attrs="([^"]*)"/.exec(tag)?.[1] ?? '{}'));
        const list = pollAnswers(answers);
        if (pollId(question, list) === id) return { question, answers: list };
      } catch {
        /* Not a poll that can be read. */
      }
    }
  }
  return null;
}
const page = (html: string): Response =>
  new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store' } });
/** What this visitor should see: the questions, or the results after a vote. */
export const GET: APIRoute = async ({ url, locals, request }) => {
  const poll = await findPoll(url.searchParams.get('id') ?? '');
  return poll
    ? page(await pollHtml(poll.question, poll.answers, locals.address, url.searchParams.get('back') ?? '/'))
    : errorResponse(404, { request });
};
export const POST: APIRoute = async ({ request, locals }) => {
  const form = await request.formData();
  const id = String(form.get('poll') ?? '');
  const poll = await findPoll(id);
  const answer = poll?.answers[Number(form.get('answer') ?? -1)];
  if (!poll || answer === undefined) return errorResponse(404, { request });
  await vote(id, answer, locals.address);
  const back = String(form.get('back') ?? '/');
  if (request.headers.get('accept') === 'text/x-poll') return page(await pollHtml(poll.question, poll.answers, locals.address, back));
  return new Response(null, {
    status: 303,
    headers: { Location: `${/^\/(?!\/)[^\s\\]*$/.test(back) ? back.split(/[?#]/)[0] : '/'}?poll=1#poll-${id}` },
  });
};
