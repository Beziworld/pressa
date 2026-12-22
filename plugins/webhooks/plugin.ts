import { isPublicType } from '@/core/types';
import { createHmac } from 'node:crypto';
import type { Comment } from '@/core/comments';
import { secret } from '@/core/fields';
import { labels, t } from '@/core/i18n';
import type { Plugin } from '@/core/plugins';
import { formatDate, permalink, type Post } from '@/core/posts';
import { siteUrl } from '@/core/render';
import { escapeHtml } from '@/core/util';

interface Hook { url: string; events: string[]; secret: string }
interface Delivery { event: string; url: string; status: number; error: string }
const EVENTS = labels({ 'post.published': 'Publikacja treści', 'post.updated': 'Zmiana opublikowanej treści', 'post.removed': 'Usunięcie lub ukrycie treści', 'comment.created': 'Nowy komentarz' });
const TIMEOUT = 8000;

export default {
  slug: 'webhooks', name: 'Webhooki', version: '1.0.0', author: 'Beziworld Custom Development',
  description: 'Powiadamia inne systemy o publikacji, zmianach i komentarzach podpisanym żądaniem POST.',
  liveOnly: true,
  needs: { network: ['*'], schedule: true },
  settings: [{
    title: 'Odbiorcy', help: 'Każde żądanie ma nagłówek X-Pressa-Signature: sha256 treści liczone wspólnym sekretem.',
    fields: [{ name: 'hooks', label: 'Webhooki', type: 'repeater', button: 'Dodaj odbiorcę', fields: [
      { name: 'url', label: 'Adres', type: 'url', required: true, placeholder: 'https://' },
      { name: 'events', label: 'Zdarzenia', type: 'checkbox', options: EVENTS },
      { name: 'secret', label: 'Sekret', type: 'secret', help: 'Zapisane w postaci zaszyfrowanej. Puste: bez zmian.' },
    ] }],
  }],
  register(api) {
    async function deliver(hook: Hook, event: string, body: string): Promise<void> {
      const delivery: Delivery = { event, url: hook.url, status: 0, error: '' };
      try {
        const key = secret(hook.secret);
        const response = await fetch(hook.url, {
          method: 'POST', body, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT),
          headers: { 'Content-Type': 'application/json', 'User-Agent': 'Pressa', 'X-Pressa-Event': event, ...(key ? { 'X-Pressa-Signature': `sha256=${createHmac('sha256', key).update(body).digest('hex')}` } : {}) },
        });
        delivery.status = response.status;
        await response.body?.cancel();
      } catch (error) {
        delivery.error = (error as Error).message.slice(0, 300);
      }
      await api.records.add('delivery', delivery);
    }
    /** Saving in the panel does not wait for the receivers. */
    function announce(event: keyof typeof EVENTS, data: unknown): void {
      const body = JSON.stringify({ event, site: siteUrl(), sent_at: new Date().toISOString(), data });
      for (const hook of (api.settings().hooks ?? []) as Hook[]) {
        if (/^https?:\/\//.test(hook.url) && hook.events?.includes(event)) deliver(hook, event, body).catch((error) => console.error('[webhooks]', error));
      }
    }
    const describe = async (post: Post) => ({ id: post.id, type: post.type, title: post.title, slug: post.slug, status: post.status, language: post.language, url: siteUrl(await permalink(post)), published_at: post.published_at, updated_at: post.updated_at });

    // Patterns have no address of their own, so there is nothing to tell about them.
    api.addAction('post.published', async (post) => { if (isPublicType(post.type)) announce('post.published', await describe(post)); });
    api.addAction('post.saved', async (post, previous) => {
      if (previous?.status !== 'publish' || !isPublicType(post.type)) return;
      announce(post.status === 'publish' ? 'post.updated' : 'post.removed', await describe(post));
    });
    api.addAction('post.trashed', async (post) => { if (post.status === 'publish' && isPublicType(post.type)) announce('post.removed', await describe(post)); });
    api.addAction('comment.created', (comment: Comment) => announce('comment.created', { id: comment.id, post_id: comment.post_id, author: comment.author, status: comment.status, content: comment.content }));
    api.schedule('prune', 'Usuwanie starych wysyłek webhooków', () => api.records.prune('delivery', new Date(Date.now() - 30 * 864e5).toISOString())).dailyAt('03:55');
    api.addScreen({
      slug: 'log', label: 'Webhooki', icon: 'webhook',
      render: async () => {
        const rows = (await api.records.list<Delivery>('delivery', { perPage: 100 })).map(({ data, created_at }) => `<tr><td>${escapeHtml(t(EVENTS[data.event as keyof typeof EVENTS] ?? data.event))}</td><td>${escapeHtml(data.url)}${data.error ? `<br><small>${escapeHtml(data.error)}</small>` : ''}</td><td><span class="status ${data.status >= 200 && data.status < 300 ? 'ok' : 'trash'}">${data.status || t('Błąd')}</span></td><td class="num">${formatDate(created_at, { dateStyle: 'medium', timeStyle: 'short' })}</td></tr>`).join('');
        return rows ? `<div class="table-wrap"><table class="list"><thead><tr><th>${t('Zdarzenie')}</th><th>${t('Adres')}</th><th>${t('Odpowiedź')}</th><th>${t('Data')}</th></tr></thead><tbody>${rows}</tbody></table></div>`
          : `<div class="panel empty">${t('Nic jeszcze nie wysłano.')}<br><a class="button" href="/admin/plugins/webhooks">${t('Dodaj odbiorcę')}</a></div>`;
      },
    });
  },
} satisfies Plugin;
