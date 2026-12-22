import type { Plugin } from '@/core/plugins';
import { t } from '@/core/i18n';
import { EVENT, SERVICE, STAY, writeDates } from './model';

export default {
  slug: 'booking', name: 'Rezerwacje i wydarzenia', version: '1.0.0', author: 'Beziworld Custom Development',
  description: 'Kalendarz wydarzeń z biletami, rezerwacja wizyt i noclegów.',
  needs: { mail: true, schedule: true },
  register(api) {
    api.addType({ name: EVENT, label: t('Wydarzenia'), singular: t('Wydarzenie'), slug: 'wydarzenia', archive: true, supports: ['editor', 'excerpt', 'thumbnail', 'revisions'], taxonomies: [] });
    api.addType({ name: SERVICE, label: t('Usługi'), singular: t('Usługa'), slug: 'uslugi', archive: true, supports: ['editor', 'excerpt', 'thumbnail', 'revisions'], taxonomies: [] });
    api.addType({ name: STAY, label: t('Noclegi'), singular: t('Nocleg'), slug: 'noclegi', archive: true, supports: ['editor', 'excerpt', 'thumbnail', 'revisions'], taxonomies: [] });
    api.addAction('post.saved', async (post) => { if (post.type === EVENT) await writeDates(post); });
  },
} satisfies Plugin;
