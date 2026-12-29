import { t } from './i18n.ts';
import { option, setOption } from './options.ts';

/**
 * A plugin that keeps failing. One mistake is logged and skipped; when more than half of what a
 * plugin does goes wrong for ten minutes, it is switched off and the owner hears about it.
 */
interface Count {
  since: number;
  good: number;
  bad: number;
}
const store = globalThis as unknown as { __pressaTrouble?: Map<string, Count>; __pressaResting?: Set<string> };
const counts = (): Map<string, Count> => (store.__pressaTrouble ??= new Map());
const resting = (): Set<string> => (store.__pressaResting ??= new Set());
const WINDOW = 10 * 6e4;
export const ENOUGH = 20;
const OWN = ['core', 'site', 'theme'];
/** Longest time a page waits for one plugin. */
export const PATIENCE = Number(process.env.PRESSA_PLUGIN_TIME) || 10_000;

export function noteCall(owner: string, failed: boolean, at = Date.now()): void {
  if (OWN.includes(owner)) return;
  let count = counts().get(owner);
  if (!count || at - count.since > WINDOW) counts().set(owner, (count = { since: at, good: 0, bad: 0 }));
  if (failed) count.bad++;
  else count.good++;
  if (failed && count.bad >= ENOUGH && count.bad > count.good && !resting().has(owner)) {
    resting().add(owner);
    void putAside(owner).catch((error) => {
      resting().delete(owner);
      console.error('[plugin]', error.message);
    });
  }
}
/** Leaves a word for the panel. Shown until somebody closes it. */
export const tellOf = (slug: string, text: string): Promise<void> =>
  setOption('packages_told', { ...option<Record<string, string>>('packages_told', {}), [slug]: text });
/** Leaves a word for the panel and writes to the owner as well. */
export async function tellOwner(slug: string, text: string): Promise<void> {
  await tellOf(slug, text);
  const { sendMail } = await import('./mail.ts');
  const { siteUrl } = await import('./render.ts');
  const { escapeHtml } = await import('./util.ts');
  if (option('admin_email'))
    await sendMail({
      topic: 'system',
      to: option('admin_email'),
      subject: `${text} ${option('site_title')}`,
      html: `<p>${escapeHtml(text)}</p><p><a href="${siteUrl('/admin/plugins')}">${escapeHtml(t('Wtyczki'))}</a></p>`,
    }).catch((error) => console.error('[mail]', error.message));
}
/** Switches a plugin off after its own faults. Its data and settings stay. */
export async function putAside(slug: string, why: 'faults' | 'stuck' = 'faults'): Promise<void> {
  counts().delete(slug);
  resting().delete(slug);
  if (!option('active_plugins').includes(slug)) return;
  const name = t((await import('./plugins.ts')).findPlugin(slug)?.name ?? slug);
  await setOption(
    'active_plugins',
    option('active_plugins').filter((item) => item !== slug),
  );
  const text =
    why === 'stuck'
      ? t('Wtyczka {name} zatrzymała stronę, więc jest wyłączona. Dane zostały.', { name })
      : t('Wtyczka {name} przewróciła się kilka razy z rzędu, więc jest wyłączona.', { name });
  (await import('./plugins.ts')).syncPlugins();
  await tellOwner(slug, text);
}
/** Gives a plugin a limited time. Its work may go on, but nobody waits for it any longer. */
export async function inTime<T>(owner: string, work: T | Promise<T>): Promise<T> {
  if (OWN.includes(owner) || !(work instanceof Promise)) return work;
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, fail) => {
        timer = setTimeout(() => fail(new Error(`${owner} did not answer in ${PATIENCE / 1000} s`)), PATIENCE);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
