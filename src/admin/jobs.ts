import { t } from '@/core/i18n';
import { formatDate } from '@/core/posts';
import { JOB_STATUS, type Job } from '@/core/queue';
import { escapeHtml } from '@/core/util';

const LOOK: Record<Job['status'], string> = { waiting: 'pending', running: 'pending', done: 'ok', failed: 'bad', stopped: '' };
/** List of long jobs with their progress. The panel refreshes it by itself while something is under way. */
export function jobList(jobs: Job[]): string {
  if (!jobs.length) return '';
  const busy = jobs.some((job) => job.status === 'waiting' || job.status === 'running');
  const rows = jobs
    .map((job) => {
      const again = job.status === 'waiting' && job.attempts > 0;
      const progress =
        job.total > 0 && ['waiting', 'running'].includes(job.status)
          ? `<br><progress max="${job.total}" value="${Math.min(job.done, job.total)}" aria-label="${escapeHtml(t(job.label))}"></progress> <small>${t('{done} z {total}', { done: job.done, total: job.total })}</small>`
          : '';
      const button = (action: string, label: string): string =>
        `<form method="post" action="/admin/schedule" class="actions"><input type="hidden" name="job" value="${job.id}"><button name="_action" value="${action}" aria-label="${escapeHtml(`${label}: ${t(job.label)}`)}">${label}</button></form>`;
      return `<tr><td><strong>${escapeHtml(t(job.label))}</strong>${progress}</td><td><span class="status ${LOOK[job.status]}">${JOB_STATUS[job.status]}</span>${job.note ? `<br><small>${escapeHtml(t(job.note))}</small>` : ''}${again ? `<br><small>${t('Następna próba: {time}', { time: formatDate(job.run_at, { timeStyle: 'short' }) })}</small>` : ''}</td><td class="num">${formatDate(job.updated_at, { dateStyle: 'medium', timeStyle: 'short' })}</td><td>${['waiting', 'running'].includes(job.status) ? button('stop', t('Zatrzymaj')) : ['failed', 'stopped'].includes(job.status) ? button('repeat', t('Spróbuj ponownie')) : ''}</td></tr>`;
    })
    .join('');
  return `<div id="jobs" data-jobs${busy ? '="busy"' : ''}><div class="table-wrap"><table class="list"><thead><tr><th>${t('Praca')}</th><th>${t('Stan')}</th><th>${t('Ostatnia zmiana')}</th><th></th></tr></thead><tbody>${rows}</tbody></table></div></div>`;
}
