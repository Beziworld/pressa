import { all, run } from '@/core/db';
import { t } from '@/core/i18n';
import { option } from '@/core/options';
import { escapeHtml } from '@/core/util';
import type { Form } from './plugin';

/** Stands for a form that was sent, next to the numbers of its steps. */
export const SENT = -1;
const KEPT = 400;
export const PERIODS = [7, 30, 90];
const dayOf = (time: number): string => new Date(time).toLocaleDateString('sv-SE', { timeZone: option('timezone') });
/** Titles of the steps that hold any fields, in the order they are shown. A form without steps has one. */
export function stepTitles(form: Pick<Form, 'inputs'>): string[] {
  const steps = [{ title: '', fields: 0 }];
  for (const input of form.inputs)
    if (input.type === 'step') steps.push({ title: input.label, fields: 0 });
    else steps.at(-1)!.fields++;
  return steps.filter((step) => step.fields).map((step) => step.title);
}

/** Who was counted within the last hour. It lives in memory only and holds shortcuts that change with the secret of the site. */
const counted = new Map<string, number>();
/** One more person on a step that day. The same person is counted once an hour, so walking back and forth changes nothing. */
export async function countStep(slug: string, step: number, person?: string): Promise<void> {
  const time = Date.now();
  if (person) {
    const key = `${person}:${slug}:${step}`;
    if ((counted.get(key) ?? 0) > time) return;
    if (counted.size > 5000) for (const [name, until] of counted) if (until <= time) counted.delete(name);
    // A crowd of made-up visitors stops being counted before it fills the memory.
    if (counted.size > 20_000) return;
    counted.set(key, time + 36e5);
  }
  // Counting is an extra: whatever goes wrong here must not lose what somebody has sent.
  try {
    const day = dayOf(time);
    const { changes } = await run(
      'UPDATE {x_forms_steps} SET people = people + 1 WHERE slug = ? AND day = ? AND step = ?',
      slug,
      day,
      step,
    );
    if (!changes) await run('INSERT INTO {x_forms_steps} (slug, day, step, people) VALUES (?, ?, ?, 1)', slug, day, step);
  } catch (error) {
    console.error('[forms]', (error as Error).message);
  }
}
export const pruneSteps = async (): Promise<void> =>
  void (await run('DELETE FROM {x_forms_steps} WHERE day < ?', dayOf(Date.now() - KEPT * 864e5)));

/** How many people began each form, how far they got and how many sent it. */
export async function stepsHtml(forms: Form[], days: number): Promise<string> {
  const rows = await all<{ slug: string; step: number; people: number }>(
    'SELECT slug, step, SUM(people) AS people FROM {x_forms_steps} WHERE day > ? GROUP BY slug, step',
    dayOf(Date.now() - days * 864e5),
  );
  const tables = forms.flatMap((form) => {
    const of = (step: number): number => Number(rows.find((row) => row.slug === form.slug && Number(row.step) === step)?.people ?? 0);
    const titles = stepTitles(form);
    const line = [
      ...titles.map((title, index) => ({
        name: titles.length > 1 ? `${index + 1}. ${title ? t(title) : t('Początek')}` : t('Zaczęte'),
        people: of(index),
      })),
      { name: t('Wysłane'), people: of(SENT) },
    ];
    if (!line.some((one) => one.people)) return [];
    // Somebody without scripts sends a form without being seen on its steps.
    const first = Math.max(1, ...line.map((one) => one.people));
    return [
      `<section class="panel"><h2>${escapeHtml(form.title)}</h2><div class="table-wrap"><table class="list"><thead><tr><th>${t('Krok')}</th><th class="num">${t('Osoby')}</th><th class="num">${t('Z zaczynających')}</th><th class="num">${t('Odeszło przed krokiem')}</th></tr></thead><tbody>${line
        .map(
          (one, index) =>
            `<tr><td>${escapeHtml(one.name)}</td><td class="num">${one.people}</td><td class="num">${Math.round((one.people / first) * 100)}%</td><td class="num">${index ? Math.max(0, line[index - 1].people - one.people) : '-'}</td></tr>`,
        )
        .join('')}</tbody></table></div></section>`,
    ];
  });
  return `<div class="filters"><p class="muted">${t('Liczymy same kroki, bez danych osób i bez ciasteczek.')}</p><nav class="tabs" aria-label="${t('Okres')}">${PERIODS.map((one) => `<a href="?list=steps&amp;days=${one}"${one === days ? ' aria-current="page"' : ''}>${t('Dni: {count}', { count: one })}</a>`).join('')}</nav></div>${tables.length ? `<div class="stack">${tables.join('')}</div>` : `<div class="panel empty">${t('W tym czasie nikt nie zaczął wypełniać formularza.')}</div>`}`;
}
