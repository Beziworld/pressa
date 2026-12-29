import type { PluginApi } from '@/core/plugins';
import { can } from '@/core/users';
import { spanOf } from './admin';
import { report, type Report } from './report';
import type { Sum } from './store';

const string = (description: string) => ({ type: 'string', description });
const numbers = ({ people, views, single }: Report) => ({
  people,
  views,
  single_page_percent: people ? Math.round((single / people) * 100) : 0,
});
const change = (now: number, before: number): number | null => (before ? Math.round(((now - before) / before) * 100) : null);

/** Numbers for assistants, read only and with the same right as the screen of statistics. */
export function addTools(api: PluginApi): void {
  api.addTool({
    name: 'summary',
    title: 'Statistics of the site',
    description:
      'People and views in a stretch of days, the most visited pages, sources and campaigns, and the same length of time before for comparison. Without dates the last 30 days. People are counted day by day, so somebody who comes back on another day counts again.',
    input: {
      properties: {
        from: string('First day, as in 2026-01-31'),
        to: string('Last day, as in 2026-01-31'),
        most: { type: 'integer', description: 'How many pages and sources to give, 10 when left out and 100 at most' },
        by_day: { type: 'boolean', description: 'Adds the numbers of every day' },
      },
    },
    allowed: (user) => can(user, 'stats'),
    run: async (args) => {
      const params = new URLSearchParams();
      for (const name of ['from', 'to'])
        if (args[name]) {
          if (!/^\d{4}-\d{2}-\d{2}$/.test(args[name]) || Number.isNaN(Date.parse(args[name]))) throw new Error('Data jest nieprawidłowa.');
          params.set(name, args[name]);
        }
      const { from, to, before } = spanOf(params);
      const [now, then] = [await report(from, to), await report(before.from, before.to)];
      const most = Math.min(100, Math.max(1, args.most ?? 10));
      const known = (name: 'page' | 'source' | 'campaign'): Map<string, Sum> => new Map(then.parts[name].map((sum) => [sum.name, sum]));
      const top = (name: 'page' | 'source' | 'campaign', empty = '') => {
        const earlier = known(name);
        return now.parts[name].slice(0, most).map((sum) => ({
          [name]: sum.name || empty,
          people: sum.people,
          views: sum.views,
          people_before: earlier.get(sum.name)?.people ?? 0,
        }));
      };
      return {
        from,
        to,
        ...numbers(now),
        before: { ...before, ...numbers(then) },
        change_percent: { people: change(now.people, then.people), views: change(now.views, then.views) },
        pages: top('page'),
        sources: top('source', 'direct or unknown'),
        campaigns: top('campaign'),
        ...(args.by_day ? { days: now.days } : {}),
      };
    },
  });
}
